# MIGRATE-AZURE: My Blog | Kế hoạch cập nhật 09/12/2026

> **Trạng thái:** Đang chuẩn bị migration, chưa tạo Azure SQL/Static Web Apps resource, chưa deploy. Tài liệu này thay thế các prompt cũ có giả định sai hoặc đã hoàn thành. Dùng với GitHub Copilot Agent trong VS Code, **mỗi lần một prompt**, xem kết quả rồi mới phê duyệt bước tiếp theo.

## 1. Mục tiêu và phạm vi

Chuyển hoàn toàn website từ **Vercel + Supabase** sang **Azure Static Web Apps Free (hybrid Next.js 16) + Azure SQL Database + đăng nhập Microsoft personal account**. GitHub tiếp tục quản lý source code. Sau khi staging, đối chiếu dữ liệu, kiểm thử và cutover thành công mới ngừng Vercel/Supabase.

| Thành phần | Hiện tại | Đích đến |
|---|---|---|
| Hosting | Vercel | Azure Static Web Apps Free, dùng hybrid Next.js |
| Blog database | Supabase PostgreSQL | Azure SQL, schema `blog` |
| Health data | Supabase PostgreSQL | Azure SQL, schema `health` |
| Family data | Supabase PostgreSQL | Azure SQL, schema `genealogy` |
| Admin auth | Supabase Auth | Microsoft **personal** account; chỉ đúng danh tính admin được phép |
| Blog data access | Supabase SDK gọi từ browser | Next.js server-side routes/data layer; SQL secrets chỉ trên server |
| Git | GitHub | Giữ GitHub; làm việc trên branch `migrate-azure` |

**Phạm vi dữ liệu:** migrate **cả 4 bảng**, dù app hiện chỉ truy vấn `posts`. Trang sức khỏe và gia đình là tính năng **tương lai**, không phải điều kiện để blog staging chạy. `blog.post_datasets` là bảng **đề xuất mới**, không phải bảng Supabase nguồn.

## 2. Nguyên tắc an toàn

1. **Không thay đổi production** Vercel, Supabase, DNS, secrets hay các resource Synapse hiện có trong quá trình chuẩn bị. Không chạy `scripts/migrate.js`: script cũ ghi vào Supabase và tham chiếu cột `date_iso` không tồn tại.
2. Chỉ làm trên `migrate-azure`; kiểm tra `git status` trước mọi thay đổi. Branch **đã tồn tại**. Không tự chạy `git pull`, commit, push, deploy hay tạo Azure resource nếu chưa được duyệt.
3. Không in, gửi hoặc commit `.env.local`, connection string, token, service-role key, bản ghi nhạy cảm. Kiểm tra `.gitignore` và cấu hình `.vscode/` trước khi thêm Git.
4. Tạo **backup đầy đủ cả 4 bảng** ở vị trí an toàn ngoài repository, có kế hoạch restore; CSV chỉ là một dạng xuất dữ liệu, cần giữ nguyên kiểu/ngày/Unicode/array và khóa.
5. Azure subscription đã xác nhận `Enabled` nhưng **không đồng nghĩa miễn phí**. Trước khi provision phải kiểm tra free offer, quota, SKU, region, firewall/network, auto-pause/auto-stop thực sự được hỗ trợ và ngân sách/cảnh báo chi phí. Không mặc định F1 hay SQL free offer đáp ứng yêu cầu hoặc không phát sinh phí.
6. Mọi API ghi phải xác thực và kiểm tra **quyền admin ở server**. Bài public chỉ trả `published = true`. Family data không được trả về khi chưa xác thực; không đưa dữ liệu riêng tư vào cache công khai.
7. Giữ Vercel/Supabase như đường rollback đến khi Azure production ổn định và dữ liệu được đối chiếu; chỉ đổi DNS sau phê duyệt riêng.

## 3. Tiến độ đã xác nhận

| Hạng mục | Trạng thái | Bằng chứng / lưu ý |
|---|---|---|
| Azure CLI | ✅ | Subscription `Azure subscription 1` ở trạng thái Enabled; 2 resource group Synapse có sẵn, không đụng tới |
| Git | ✅ | Branch `migrate-azure`, commit khi review `baf2d92`; trạng thái commit mới nhất **cần kiểm tra lại** |
| Local blog | ✅ | `npm run dev` và trang blog hoạt động, Supabase kết nối |
| `date_iso` → `date_publish` | ✅ Đã sửa trong working tree theo báo cáo | Admin và form sửa ngày; build passed; **chưa có xác nhận commit** |
| Lint | ⚠️ | `react-hooks/set-state-in-effect` có sẵn trong `PostForm.js`; lint chuẩn chưa pass, lint bỏ qua riêng rule này pass |
| Warnings | ⚠️ | Next.js middleware convention deprecated; Node `module.register()` warning; chưa xử lý |
| Supabase row counts | ✅ | SQL Editor `COUNT(*)` 09/12/2026: tổng 2.496 |
| Columns/nullability/defaults | ✅ | Đã kiểm tra qua `information_schema.columns` |
| PK/FK/unique | ✅ | Đã kiểm tra qua `information_schema.table_constraints` |
| Indexes / triggers | ✅ | Chỉ có các index do PK/UNIQUE tạo; không có trigger nào được trả về từ `information_schema.triggers` |
| RLS / FK actions | ✅ Một phần | Hai policy `posts` và `NO ACTION` của hai FK family đã xác minh; policy của ba bảng còn lại chưa được cung cấp |
| `posts.id` identity | ✅ | `BY DEFAULT`, start 1, increment 1, cache 1, no cycle; next ID là 5 tại thời điểm kiểm tra |
| Key lengths / family arrays / timezone | ✅ | Key lengths và UTC đã xác minh; `children`: 0 NULL, 1 empty, 7 nonempty, 20 phần tử; kiểm tra lại sequence và ID trước lần migrate cuối |
| Azure DDL | 📝 | `database/schema.sql` được chấp nhận làm bản nháp để chuẩn bị script; chưa chạy |
| Migration script | 📝 | `scripts/migrate-to-azure-sql.js` là bản nháp để review; chưa kết nối hoặc chạy |
| Azure resources | ⏳ | Chưa tạo |

**Lưu ý về Git:** Trước khi làm tiếp, chạy `git status` và `git log -1 --oneline`; nếu phần sửa ngày chưa commit thì review rồi commit **chỉ các file liên quan**, không đưa `.vscode/`, `.env.local` hay tài liệu vào commit ngoài ý muốn.

## 4. Baseline Supabase đã kiểm chứng

### Số bản ghi (COUNT(*) trên Supabase SQL Editor, 09/12/2026)

| Bảng | Số dòng | Khóa / ràng buộc xác nhận |
|---|---:|---|
| `public.posts` | 4 | PK `id`, UNIQUE `slug` |
| `public.daily_metrics` | 2.455 | PK `date` |
| `public.individuals` | 29 | PK `id` |
| `public.families` | 8 | PK `id`; FK `husband_id` → `individuals.id`, `wife_id` → `individuals.id` |
| **Tổng** | **2.496** | `family_children` sẽ là bảng mới, không cộng vào tổng nguồn |

### Cột nguồn (tên và kiểu PostgreSQL)

- **posts (14 cột):** `id bigint NOT NULL`; `title_vi text NOT NULL DEFAULT ''`; `slug text NOT NULL DEFAULT ''`; `excerpt_en text NULL DEFAULT ''`; `content_en text NULL`; `category text NULL`; `date_publish date NULL`; `published boolean NULL`; `created_at timestamp without time zone NULL`; `lang text NOT NULL DEFAULT 'both'`; `title_en text NOT NULL`; `excerpt_vi text NOT NULL`; `content_vi text NULL`; `date_update date NULL`. Không có `date_iso`. Thứ tự ordinal_position nhảy từ 6 sang 8, không có nghĩa là thiếu cột hiện hữu.
- **daily_metrics (16 cột):** `date date NOT NULL`; các cột `double precision NULL`: `steps_xiaomi`, `distance_km`, `hr_avg`, `hr_min`, `hr_max`, `resting_hr`, `spo2_avg`, `stress_avg`, `calories`, `sleep_sessions`, `sleep_total_hours`, `longest_sleep_hours`, `steps_iphone`, `steps_final`; `steps_source text NULL`.
- **individuals (12 cột):** `id text NOT NULL`; các cột `text NULL`: `full_name`, `given_name`, `surname`, `sex`, `birth_year`, `birth_place`, `death_year`, `death_place`, `photo_url`, `family_child`; `created_at timestamp without time zone NULL DEFAULT now()`.
- **families (5 cột):** `id text NOT NULL`; `husband_id text NULL`; `wife_id text NULL`; `children text[] NULL`; `created_at timestamp without time zone NULL DEFAULT now()`.

### Constraints, policies và metadata bổ sung

- **Indexes:** đã báo cáo PK/UNIQUE bên dưới, không có index bổ sung nào được báo cáo.
- **Triggers:** không có trigger nào được trả về từ `information_schema.triggers`.
- **Trạng thái RLS:** RLS được báo bật trên cả bốn bảng; chính sách chi tiết được cung cấp ở đây chỉ dành cho `posts`.
- **RLS trên `posts`:** SELECT công khai chỉ khi `published = true`; người dùng Supabase `authenticated` được quản lý bài viết. Khi chuyển ứng dụng, không cho phép mọi tài khoản Microsoft đã đăng nhập tự động ghi dữ liệu: kiểm tra danh tính/quyền admin ở server-side API.
- **RLS trên `daily_metrics`, `individuals`, `families`:** chính sách chi tiết chưa được cung cấp. Azure SQL không tự kế thừa RLS từ Supabase; phải xác định và triển khai quyền phù hợp trước khi mở các API tương ứng.
- **Foreign keys:** `families.husband_id` và `families.wife_id` tham chiếu `individuals.id`; cả `ON UPDATE` và `ON DELETE` đều là `NO ACTION`.
- **Identity:** `posts.id` là `GENERATED BY DEFAULT AS IDENTITY`, sequence `public.posts_id_seq`, start/min 1, increment 1, max `9223372036854775807`, `NO CYCLE`, cache 1. `last_value = 4` và `is_called = true`, nên ID tiếp theo là 5 tại thời điểm xác minh. Trước lần migration cuối cần đọc lại sequence và các ID hiện có.
- **Độ dài khóa đích:** `posts.slug NVARCHAR(100)`; `individuals.id`, `families.id`, `families.husband_id`, `families.wife_id` và `family_children.family_id` đều `NVARCHAR(50)`, cùng collation `Latin1_General_100_BIN2` để các cột FK tương thích.
- **`families.children`:** 8 gia đình; 0 NULL array, 1 empty array, 7 nonempty arrays, tổng 20 phần tử. Các mảng không rỗng một chiều và bắt đầu ở chỉ số 1. Dùng `ordinal` để giữ thứ tự. Cả 8 gia đình hiện có phải được nhập với `children_was_null = 0`; marker mặc định `1` trong DDL chỉ dành cho gia đình mới khi ứng dụng không cung cấp array.
- **Timezone:** timezone PostgreSQL đã xác minh là UTC. Dùng `datetime2(6)` và `SYSUTCDATETIME()` cho default tạo bản ghi mới theo UTC; dữ liệu timestamp hiện có được giữ nguyên, không đổi timezone. Lưu ý `now()` của PostgreSQL ổn định tại thời điểm bắt đầu transaction, còn `SYSUTCDATETIME()` lấy thời điểm hiện tại khi được gọi; đây là mapping phù hợp cho creation-time UTC, nhưng không đồng nhất tuyệt đối về transaction-time.

## 5. DDL Azure SQL đề xuất, được chấp nhận làm bản nháp chuẩn bị script

| Nguồn | Đích | Lưu ý |
|---|---|---|
| `public.posts` | `blog.posts` | Bảo toàn `id`, `slug` unique, ngày xuất bản, nội dung Unicode |
| `public.daily_metrics` | `health.daily_metrics` | Giữ PK `date`; `double precision` → `float(53)` |
| `public.individuals` | `genealogy.individuals` | Dùng `nvarchar`, giữ `birth_year`/`death_year` là text ban đầu |
| `public.families` | `genealogy.families` | Giữ FK husband/wife sang individuals |
| `families.children text[]` | `genealogy.family_children` | Mỗi phần tử thành một dòng `family_id`, `ordinal`, `child_value`; giữ NULL elements và thứ tự; giữ marker để phân biệt NULL array với empty array |
| Không có ở nguồn | `blog.post_datasets` | **Tùy chọn, giai đoạn tính năng mới**, không cần để hoàn thành migration |

DDL đề xuất ở `database/schema.sql` dùng các độ dài khóa đã thống nhất: `slug NVARCHAR(100)` và ID/FK gia đình `NVARCHAR(50)`. Các cột liên quan FK dùng cùng kiểu và collation. Trước khi nhập, kiểm tra giá trị nguồn không vượt các độ dài đích.

Các PK của bảng nguồn được tạo clustered trong DDL SQL Server: `posts.id` là khóa tăng dần hẹp; `daily_metrics.date` phù hợp truy vấn theo ngày; ID `NVARCHAR(50)` rộng 100 byte và phù hợp giới hạn khóa. `family_children` dùng PK clustered `(family_id, ordinal)`; kích thước tối đa là 104 byte. `posts.slug` có unique nonclustered index.

`families.children` được chuẩn hóa: `children_was_null = 1` khi nguồn là NULL; giá trị 0 khi nguồn là empty/nonempty array. Snapshot đã xác minh có 0 NULL arrays, 1 empty array, 7 nonempty arrays và 20 phần tử; do đó cả 8 dòng `genealogy.families` được nhập với `children_was_null = 0`. Mỗi phần tử (kể cả NULL) có một dòng, `ordinal` giữ vị trí và khóa chính vẫn là `(family_id, ordinal)`. Không đặt FK từ `child_value` sang `individuals.id` vì nguồn không có FK đó.

Các cột text dùng `nvarchar`; `boolean` → `bit`; `date` → `date`; `timestamp without time zone` → `datetime2(6)`; `double precision` → `float(53)`. Hai cột `created_at` có default nguồn `now()` được đề xuất dùng `SYSUTCDATETIME()` vì timezone nguồn là UTC; default này lấy thời điểm gọi, không có tính ổn định theo transaction như PostgreSQL `now()`. Timestamp cũ được nạp nguyên giá trị, không chuyển đổi. `posts.created_at` không có default ở nguồn nên cũng không có default ở đích.

## 6. Các bước tiếp theo và prompt cho GitHub Copilot Agent

### Bước A: Chốt thay đổi code ngày xuất bản

Kiểm tra `git status`; xem diff 4 file `app/admin/page.js`, `app/admin/components/PostForm.js`, `app/blog/page.js`, `app/blog/[slug]/page.js`; xác nhận không thay ngày bài cũ khi sửa, build đã pass. Chỉ commit sau khi bạn duyệt. Không chạy script ghi dữ liệu để test trên production.

### Bước B: Xác minh metadata trước lần migration cuối (read-only)

Các metadata đã xác minh được ghi tại phần 4. Trước migration cuối, chỉ đọc lại sequence state và ID hiện có của `posts`; xác nhận key lengths nguồn phù hợp với độ dài đích; xác nhận `children` vẫn có 0 NULL arrays, 1 empty, 7 nonempty và 20 phần tử. Nếu schema hoặc số lượng khác baseline, dừng và cập nhật kế hoạch trước khi nạp. Không dùng `nextval()` để kiểm tra sequence vì lệnh đó làm thay đổi trạng thái.

**Prompt Agent:**

```text
Read MIGRATE-AZURE.md. We are migrating all four Supabase tables to Azure SQL.
Verified source counts: posts 4, daily_metrics 2455, individuals 29, families 8.
Verified PK/FK/unique constraints and column types are documented in this file.
Review the verified metadata in MIGRATE-AZURE.md. Propose read-only SQL queries
to recheck posts.id sequence state and IDs, target key-length compatibility,
and children array statistics (NULL, empty, nonempty, total elements) before
the final migration. Do not call nextval(), read record contents, or expose
secrets. Do not modify code, database, Azure, or Git. Wait for query results.
```

### Bước C: Review schema và migration script OFFLINE

`database/schema.sql` là DDL nháp được chấp nhận chỉ để chuẩn bị migration script; chưa được duyệt thực thi. `scripts/migrate-to-azure-sql.js` mặc định chỉ in kế hoạch. Khi chạy trực tiếp bằng CLI, script nạp `.env.local` bằng dotenv mà không ghi đè biến đã có trong process; khi được import bởi mock tests, script không đọc file này. Migration yêu cầu cờ xác nhận, source connection chỉ đọc, `AZURE_SQL_TARGET_KIND=staging`, và đối chiếu cả `SERVERPROPERTY('ServerName')` lẫn `DB_NAME()` với `AZURE_SQL_STAGING_SERVER` / `AZURE_SQL_STAGING_DATABASE`; target tables phải rỗng.

Staging connection dùng cấu hình `mssql` dạng object với các biến `AZURE_SQL_SERVER` (hostname/FQDN), `AZURE_SQL_STAGING_DATABASE`, `AZURE_SQL_USERNAME` và `AZURE_SQL_PASSWORD`; TLS luôn đặt `encrypt: true` và `trustServerCertificate: false`. `AZURE_SQL_STAGING_SERVER` là allowlist riêng, phải khớp giá trị `SERVERPROPERTY('ServerName')`. `scripts/azure-sql-tools.js` chỉ dùng cấu hình có cấu trúc này. Migration script ưu tiên các biến có cấu trúc và vẫn hỗ trợ `AZURE_SQL_CONNECTION_STRING` cũ khi chưa có biến credentials có cấu trúc, để giữ backward compatibility. Chỉ giữ credentials trong môi trường local/server-side; không in hoặc commit chúng. Lệnh `--verify-before-cutover` tiếp tục dùng connection riêng `AZURE_SQL_READONLY_CONNECTION_STRING`, còn source URL là `SUPABASE_READONLY_URL`.

Mỗi lần import tạo hash SHA-256 cho toàn bộ cột đã chọn của cả năm bảng (kể cả NULL, Unicode, ngày/giờ, floats, IDs, quan hệ và từng child ordinal/value). Snapshot nằm trong PostgreSQL `REPEATABLE READ READ ONLY`; script đọc lại source sau khi ghi target nhưng trước commit, rồi so sánh fingerprint, danh sách/kiểu cột và sequence state. Target được đọc lại và so sánh toàn bộ fingerprint trong cùng transaction trước commit. Manifest trạng thái `commit-pending` được ghi trước commit; sau commit chuyển sang `imported`. `--verify-before-cutover` đọc lại source và staging, kiểm tra cả server/database identity, toàn bộ data fingerprint và sequence state. Nếu commit có kết quả không rõ, lệnh verify chỉ đánh dấu manifest imported sau khi toàn bộ dữ liệu target và identity khớp; migration không tự xóa hoặc sửa target khi khác nhau. Manifest chỉ có hash/metadata, không có row values; hash vẫn cần được giữ riêng tư. `AZURE_MIGRATION_MANIFEST` phải là đường dẫn tuyệt đối ngoài repository.

Target import dùng một transaction; lỗi trước commit rollback dữ liệu. `IDENTITY_INSERT` luôn được tắt trong cleanup; nếu cleanup lỗi, script thử lại sau rollback và đóng pool. `DBCC CHECKIDENT` dùng giá trị tính bằng BigInt chính xác từ source sequence và max source ID; script xác minh seed/increment, `IDENT_CURRENT`, next ID và max target ID. SQL Server identity state có thể không rollback cùng dữ liệu: retry chỉ được tiếp tục nếu target rỗng và manifest pending trùng source snapshot. Nếu target không rỗng, script dừng để verify/recovery; không tự xóa dữ liệu.

`pg` trả bigint dưới dạng chuỗi và script giữ nguyên chuỗi; khi gửi `posts.id`, nó dùng `varchar(20)` rồi `CONVERT(bigint, @parameter)` trong SQL Server để tránh ép qua JavaScript `Number`. Date/timestamp được đọc thành text để tránh `Date` và mất microseconds; timestamp được chuyển sang `datetime2(6)` không áp timezone. Floats dùng SQL `float(53)`/`sql.Float`, kiểm tra hữu hạn và được kiểm tra lại qua fingerprint. Bộ test mock không mở kết nối.

Script cần Node dependencies `pg` và `mssql`, đã được khai báo trong `package.json` và lockfile. Trước khi chạy thật phải xác nhận source reader có thể đọc đủ dữ liệu theo RLS, không dùng `service_role` API key hoặc thay đổi policy trong bước chuẩn bị. Source phải ngừng ghi từ lúc snapshot đến hết cutover; hash cuối phát hiện khác biệt tại thời điểm kiểm tra nhưng không thể ngăn một writer thay đổi dữ liệu ngay sau lần kiểm tra. Nếu không thể duy trì write-freeze, cần một quy trình delta/replication riêng được duyệt trước. Backup và test restore vẫn phải hoàn tất trước khi tạo database staging.

**Prompt Agent:**

```text
Review MIGRATE-AZURE.md, database/schema.sql, and
scripts/migrate-to-azure-sql.js against the verified source metadata. Report
any mismatch in columns, nullability, defaults, keys, collations, FK actions,
identity handling, rollback behavior, or child-array representation. Static
review only: do not run the script, execute SQL, access row contents, create
Azure resources, deploy, commit, or push. Wait for approval before execution.
```

### Bước D: Azure staging, chỉ sau khi duyệt chi phí

Kiểm tra chi phí, quota, region, SKU và chính sách tạm dừng thực tế; xin phê duyệt trước khi tạo resource group riêng (đề xuất `rg-my-blog`, `southeastasia`), Azure SQL staging và Static Web Apps staging. Không dùng resource group Synapse. Nhập bản sao dữ liệu, đối chiếu **4 / 2455 / 29 / 8** tại thời điểm snapshot; nếu nguồn đổi thì lấy baseline mới. Kiểm thử Unicode, ngày, ID, quan hệ family và child order. Chỉ bật API truy cập dữ liệu gia đình sau khi có kiểm soát quyền phù hợp.

### Bước E: Thay Supabase và auth trong code

Thay truy vấn browser bằng server-side data layer + API parameterized queries; public chỉ đọc bài published. Admin CRUD phải kiểm tra session và allowlist **Microsoft personal account** ở server. Auth.js được dùng cho Microsoft personal-account OIDC; kiểm thử callback trên localhost/staging với đúng redirect URI. Azure Static Web Apps hỗ trợ hybrid Next.js, App Router, server-rendered pages và API routes, nhưng phải xác nhận các route này trong staging trước cutover. Không chỉ dựa vào email hoặc bảo vệ trang UI; kiểm tra định danh ổn định và quyền tại từng write endpoint.

### Bước F: Deploy staging → cutover → dọn dẹp

Kiểm thử build, lint (xử lý rule tồn đọng), read/write, ẩn bài unpublished, auth allowlist, quyền truy cập family, data reconciliation, rollback, monitoring. Triển khai staging trước. Kiểm tra custom-domain/HTTPS hỗ trợ ở SKU chọn và chi phí trước khi đổi DNS. Chỉ sau phê duyệt mới chuyển domain, giữ Vercel/Supabase trong giai đoạn theo dõi, backup và ngừng dịch vụ cũ.

## 7. Tính năng tương lai, không chặn migration

- **Sơ đồ gia đình:** dữ liệu từ `genealogy.individuals`, `families`, `family_children`; dùng dữ liệu giả khi phát triển. Chỉ trả dữ liệu sau xác thực server-side; nếu dùng mật khẩu chia sẻ phải hash, rate-limit, cookie httpOnly/secure, chống cache public, và không lộ ảnh/thông tin trong static assets.
- **Dashboard sức khỏe:** dữ liệu từ `health.daily_metrics`; nếu quyết định công khai thì chỉ cho API read-only trả số liệu tổng hợp theo tuần/tháng, không lộ từng bản ghi hay dữ liệu thô trong code/GitHub. Cần xem xét quyền riêng tư trước khi công bố.

## 8. Checklist phê duyệt

- [ ] Review/commit riêng date-field fix (nếu chưa commit)
- [x] Xác minh 4 bảng và COUNT(*) = 2.496 tại 09/12/2026
- [x] Xác minh column schema và PK/FK/unique
- [x] Xác minh indexes/triggers, posts RLS policies, identity và FK actions
- [ ] Xác minh RLS policies của daily_metrics, individuals và families
- [ ] Xác minh trước migration cuối sequence state, source IDs, độ dài key và array statistics
- [x] Xác nhận family arrays: 0 NULL, 1 empty, 7 nonempty, 20 elements
- [x] Tạo `database/schema.sql` làm DDL nháp chuẩn bị script (chưa chạy)
- [x] Tạo `scripts/migrate-to-azure-sql.js` làm bản nháp review (chưa chạy)
- [ ] Chạy source/target fingerprint verification trước cutover sau khi được duyệt
- [ ] Backup đầy đủ 4 bảng ngoài repository và kiểm tra restore
- [ ] Review/phê duyệt Azure SQL DDL + script + mapping array + identity
- [ ] Review chi phí, giới hạn và đồng ý tạo Azure staging
- [ ] Đối chiếu dữ liệu sau import và test ứng dụng staging
- [ ] Xác nhận personal Microsoft account auth/allowlist
- [ ] Phê duyệt cutover DNS, monitoring và rollback
- [ ] Ngừng Supabase/Vercel sau giai đoạn theo dõi
