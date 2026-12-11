'use strict';

const STRUCTURED_ENV_KEYS = Object.freeze([
  'AZURE_SQL_SERVER',
  'AZURE_SQL_STAGING_DATABASE',
  'AZURE_SQL_USERNAME',
  'AZURE_SQL_PASSWORD',
]);

const STRUCTURED_CREDENTIAL_KEYS = Object.freeze([
  'AZURE_SQL_SERVER',
  'AZURE_SQL_USERNAME',
  'AZURE_SQL_PASSWORD',
]);

function createStagingSqlConfig(env = process.env) {
  for (const name of STRUCTURED_ENV_KEYS) {
    if (!env[name]) {
      throw new Error(`Missing required environment variable: ${name}`);
    }
  }

  return {
    server: env.AZURE_SQL_SERVER,
    database: env.AZURE_SQL_STAGING_DATABASE,
    user: env.AZURE_SQL_USERNAME,
    password: env.AZURE_SQL_PASSWORD,
    options: {
      encrypt: true,
      trustServerCertificate: false,
    },
  };
}

function getMigrationTargetConfig(env = process.env) {
  const hasStructuredCredentials = STRUCTURED_CREDENTIAL_KEYS.some(
    (name) => Boolean(env[name]),
  );
  if (hasStructuredCredentials || !env.AZURE_SQL_CONNECTION_STRING) {
    return createStagingSqlConfig(env);
  }
  return env.AZURE_SQL_CONNECTION_STRING;
}

module.exports = {
  createStagingSqlConfig,
  getMigrationTargetConfig,
};
