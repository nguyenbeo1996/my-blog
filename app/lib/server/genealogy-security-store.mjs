import "server-only";
import { createHmac } from "node:crypto";
import sql from "mssql";

const HASH_PATTERN = /^scrypt\$131072\$8\$1\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{43}$/;
const TOKEN_PATTERN = /^[0-9a-f]{64}$/;
const usedPools = new WeakSet();

function storeError(code) {
  const error = new Error("Security store operation failed.");
  error.code = code;
  return error;
}

function assertHash(hash) {
  if (typeof hash !== "string" || !HASH_PATTERN.test(hash)) throw new TypeError("Invalid password hash.");
}

function assertToken(tokenHash) {
  if (typeof tokenHash !== "string" || !TOKEN_PATTERN.test(tokenHash)) throw new TypeError("Invalid token digest.");
  return Buffer.from(tokenHash, "hex");
}

function assertVersion(version) {
  if (!Number.isInteger(version) || version < 1 || version > 2147483647) {
    throw new TypeError("Invalid credential version.");
  }
}

function booleanResult(result) {
  const value = result.recordset?.[0]?.value;
  if (value !== true && value !== false && value !== 0 && value !== 1) {
    throw new Error("Invalid security store result.");
  }
  return Boolean(value);
}

export function createGenealogySecurityStore({ getPool, rateLimitHmacKey, rateLimitMode = "client", createTransaction = (pool) => new sql.Transaction(pool) }) {
  if (typeof getPool !== "function" || !Buffer.isBuffer(rateLimitHmacKey) || rateLimitHmacKey.length < 32) {
    throw new TypeError("A pool provider and at least 32 bytes of HMAC key are required.");
  }
  if (typeof createTransaction !== "function") throw new TypeError("A transaction provider is required.");
  if (!["client", "global"].includes(rateLimitMode)) throw new TypeError("Invalid rate limit mode.");
  const key = Buffer.from(rateLimitHmacKey);
  const request = (mutation = false, signal) => {
    const inputs = [];
    return {
      input(...args) { inputs.push(args); },
      async query(statement) {
        let pool;
        let transaction;
        let active = false;
        let committing = false;
        let req;
        let onAbort;
        let cancelFailed = false;
        let result;
        let failure;
        try {
          if (signal?.aborted) throw storeError("SECURITY_SQL_CANCELLED");
          pool = await getPool();
          if (!pool || typeof pool !== "object" || usedPools.has(pool)) {
            pool = null;
            throw storeError("SECURITY_SQL_POOL_REUSED");
          }
          usedPools.add(pool);
          if (pool.config?.pool?.max !== 1 || pool.config.pool.min !== 0 ||
              typeof pool.close !== "function" || typeof pool.request !== "function") {
            pool = null;
            throw storeError("SECURITY_SQL_INVALID_POOL");
          }
          if (mutation) {
            transaction = createTransaction(pool);
            await transaction.begin();
            active = true;
          }
          if (signal?.aborted) throw storeError("SECURITY_SQL_CANCELLED");
          req = mutation ? transaction.request() : pool.request();
          onAbort = () => {
            try {
              req.cancel();
            } catch {
              cancelFailed = true;
            }
          };
          if (signal) {
            signal.addEventListener("abort", onAbort, { once: true });
            if (signal.aborted) throw storeError("SECURITY_SQL_CANCELLED");
          }
          for (const args of inputs) req.input(...args);
          result = await req.query(statement);
          if (signal?.aborted) throw storeError("SECURITY_SQL_CANCELLED");
          if (signal && onAbort) signal.removeEventListener("abort", onAbort);
          onAbort = null;
          if (mutation) {
            committing = true;
            await transaction.commit();
            active = false;
            if (signal?.aborted) throw storeError("SECURITY_SQL_OUTCOME_UNKNOWN");
          }
        } catch (error) {
          failure = cancelFailed ? storeError("SECURITY_SQL_CANCEL_FAILED")
            : ["SECURITY_SQL_POOL_REUSED", "SECURITY_SQL_INVALID_POOL", "SECURITY_SQL_CANCELLED"].includes(error?.code)
              ? error : storeError(committing ? "SECURITY_SQL_OUTCOME_UNKNOWN" : "SECURITY_SQL_FAILED");
          if (active && !committing) {
            try {
              await transaction.rollback();
            } catch {
              failure = storeError("SECURITY_SQL_ROLLBACK_UNCONFIRMED");
            }
          }
        } finally {
          if (signal && onAbort) signal.removeEventListener("abort", onAbort);
          if (pool && typeof pool.close === "function") {
            try {
              await pool.close();
            } catch {
              if (!failure) failure = storeError("SECURITY_SQL_CLEANUP_UNCONFIRMED");
              failure.cleanupUnconfirmed = true;
            }
          }
        }
        if (failure) throw failure;
        return result;
      },
    };
  };
  return Object.freeze({
    async initializeCredential({ hash, signal }) {
      assertHash(hash);
      const req = request(true, signal);
      req.input("hash", sql.VarChar(255), hash);
      return booleanResult(await req.query(`
        /* gs:initialize */
        INSERT INTO [genealogy_security].[credential] ([id],[password_hash],[version],[updated_at])
        SELECT 1, @hash, 1, SYSUTCDATETIME()
        WHERE NOT EXISTS (SELECT 1 FROM [genealogy_security].[credential] WITH (UPDLOCK, HOLDLOCK) WHERE [id] = 1);
        SELECT CAST(@@ROWCOUNT AS bit) AS [value];
      `));
    },
    async getCredential({ signal } = {}) {
      const req = request(false, signal);
      const result = await req.query(`
        /* gs:credential */
        SELECT [password_hash], [version]
        FROM [genealogy_security].[credential] WITH (READCOMMITTEDLOCK) WHERE [id] = 1;
      `);
      const rows = result.recordset;
      if (!Array.isArray(rows) || rows.length > 1) throw new Error("Invalid security store result.");
      if (!rows.length) return null;
      assertHash(rows[0].password_hash);
      assertVersion(rows[0].version);
      return { hash: rows[0].password_hash, version: rows[0].version };
    },
    async rotateCredential({ hash, signal }) {
      assertHash(hash);
      const req = request(true, signal);
      req.input("hash", sql.VarChar(255), hash);
      return booleanResult(await req.query(`
        /* gs:rotate */
        UPDATE [genealogy_security].[credential]
        SET [password_hash] = @hash, [version] = [version] + 1, [updated_at] = SYSUTCDATETIME()
        WHERE [id] = 1 AND [version] < 2147483647;
        SELECT CAST(@@ROWCOUNT AS bit) AS [value];
      `));
    },
    async revokeAllSessions({ signal } = {}) {
      const req = request(true, signal);
      return booleanResult(await req.query(`
        /* gs:revoke-sessions */
        UPDATE [genealogy_security].[credential]
        SET [version] = [version] + 1, [updated_at] = SYSUTCDATETIME()
        WHERE [id] = 1 AND [version] < 2147483647;
        SELECT CAST(@@ROWCOUNT AS bit) AS [value];
      `));
    },
    async createSessionIfCurrent({ tokenHash, credentialVersion, signal }) {
      const token = assertToken(tokenHash);
      assertVersion(credentialVersion);
      const req = request(true, signal);
      req.input("token", sql.Binary(32), token);
      req.input("version", sql.Int, credentialVersion);
      return booleanResult(await req.query(`
        /* gs:create-session */
        DECLARE @now datetime2(3) = SYSUTCDATETIME();
        INSERT INTO [genealogy_security].[sessions] ([token_hash],[credential_version],[created_at],[expires_at])
        SELECT @token, [version], @now, DATEADD(hour, 12, @now)
        FROM [genealogy_security].[credential] WITH (UPDLOCK, HOLDLOCK)
        WHERE [id] = 1 AND [version] = @version;
        SELECT CAST(@@ROWCOUNT AS bit) AS [value];
      `));
    },
    async isSessionValid({ tokenHash, signal }) {
      const token = assertToken(tokenHash);
      const req = request(false, signal);
      req.input("token", sql.Binary(32), token);
      return booleanResult(await req.query(`
        /* gs:validate-session */
        SELECT CAST(CASE WHEN EXISTS (
          SELECT 1 FROM [genealogy_security].[sessions] AS s WITH (READCOMMITTEDLOCK)
          JOIN [genealogy_security].[credential] AS c WITH (READCOMMITTEDLOCK)
            ON c.[id] = 1 AND c.[version] = s.[credential_version]
          WHERE s.[token_hash] = @token AND s.[expires_at] > SYSUTCDATETIME()
        ) THEN 1 ELSE 0 END AS bit) AS [value];
      `));
    },
    async consumeAttempt({ clientKey, signal }) {
      if (rateLimitMode === "global") {
        const req = request(true, signal);
        return booleanResult(await req.query(`
          /* gs:global-attempt */
          DECLARE @window datetime2(0) = DATEADD(minute,
            DATEDIFF(minute, CONVERT(datetime2(0), '20000101', 112), SYSUTCDATETIME()) / 15 * 15,
            CONVERT(datetime2(0), '20000101', 112));
          DECLARE @global binary(32) = CONVERT(binary(32), 0x);
          DECLARE @g int;
          SELECT @g = [attempts] FROM [genealogy_security].[rate_limits] WITH (UPDLOCK, HOLDLOCK)
            WHERE [window_start] = @window AND [kind] = 1 AND [key_hash] = @global;
          IF @g IS NULL
          BEGIN
            SET @g = 1;
            INSERT INTO [genealogy_security].[rate_limits] VALUES (@window, 1, @global, @g);
          END
          ELSE
          BEGIN
            SET @g = CASE WHEN @g < 31 THEN @g + 1 ELSE 31 END;
            UPDATE [genealogy_security].[rate_limits] SET [attempts] = @g
              WHERE [window_start] = @window AND [kind] = 1 AND [key_hash] = @global;
          END;
          SELECT CAST(CASE WHEN @g <= 30 THEN 1 ELSE 0 END AS bit) AS [value];
        `));
      }
      if (typeof clientKey !== "string" || !clientKey || clientKey.length > 256) {
        throw new TypeError("Invalid trusted client key.");
      }
      const digest = createHmac("sha256", key).update(clientKey, "utf8").digest();
      const req = request(true, signal);
      req.input("client", sql.Binary(32), digest);
      return booleanResult(await req.query(`
        /* gs:attempt */
          DECLARE @window datetime2(0) = DATEADD(minute,
            DATEDIFF(minute, CONVERT(datetime2(0), '20000101', 112), SYSUTCDATETIME()) / 15 * 15,
            CONVERT(datetime2(0), '20000101', 112));
          DECLARE @global binary(32) = CONVERT(binary(32), 0x);
          DECLARE @g int, @c int;
          SELECT @g = [attempts] FROM [genealogy_security].[rate_limits] WITH (UPDLOCK, HOLDLOCK)
            WHERE [window_start] = @window AND [kind] = 1 AND [key_hash] = @global;
          IF @g IS NULL
          BEGIN
            SET @g = 1;
            INSERT INTO [genealogy_security].[rate_limits] VALUES (@window, 1, @global, @g);
          END
          ELSE
          BEGIN
            SET @g = CASE WHEN @g < 101 THEN @g + 1 ELSE 101 END;
            UPDATE [genealogy_security].[rate_limits] SET [attempts] = @g
              WHERE [window_start] = @window AND [kind] = 1 AND [key_hash] = @global;
          END;
          SET @c = 6;
          IF @g <= 100
          BEGIN
            SET @c = NULL;
            SELECT @c = [attempts] FROM [genealogy_security].[rate_limits] WITH (UPDLOCK, HOLDLOCK)
              WHERE [window_start] = @window AND [kind] = 0 AND [key_hash] = @client;
            IF @c IS NULL
            BEGIN
              SET @c = 1;
              INSERT INTO [genealogy_security].[rate_limits] VALUES (@window, 0, @client, @c);
            END
            ELSE
            BEGIN
              SET @c = CASE WHEN @c < 6 THEN @c + 1 ELSE 6 END;
              UPDATE [genealogy_security].[rate_limits] SET [attempts] = @c
                WHERE [window_start] = @window AND [kind] = 0 AND [key_hash] = @client;
            END;
          END;
          SELECT CAST(CASE WHEN @g <= 100 AND @c <= 5 THEN 1 ELSE 0 END AS bit) AS [value];
      `));
    },
    async cleanup({ signal } = {}) {
      const req = request(true, signal);
      await req.query(`
        /* gs:cleanup */
        DELETE TOP (1000) FROM [genealogy_security].[sessions] WHERE [expires_at] <= SYSUTCDATETIME();
        DELETE TOP (1000) FROM [genealogy_security].[rate_limits]
          WHERE [window_start] < DATEADD(hour, -1, SYSUTCDATETIME());
      `);
    },
  });
}
