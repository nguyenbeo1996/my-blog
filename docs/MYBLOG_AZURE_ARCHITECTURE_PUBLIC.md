# My Blog — Microsoft Azure Architecture (Public Overview)

> **Mục đích:** Tóm tắt kiến trúc My Blog để chia sẻ công khai, đồng thời tránh công bố các định danh hạ tầng và chi tiết dữ liệu không cần thiết.
> **Phạm vi:** Website My Blog trên Microsoft Azure. Tình trạng hạ tầng và cấu hình live chưa được kiểm tra trực tiếp trong tài liệu này.

## Phạm vi và mức độ xác minh

- Website và công nghệ được mô tả dựa trên thông tin dự án và tài liệu hiện có.
- Hành vi ứng dụng được mô tả ở mức kiến trúc; chi tiết triển khai phụ thuộc phiên bản source code và cấu hình đang chạy.
- Tên resource, SQL server/database, SQL usernames, subscription/tenant IDs, secrets, và số dòng của dữ liệu Health/Family được cố ý lược bỏ.
- Các database grants, cấu hình Azure, phiên bản được triển khai, trạng thái DNS, backup và monitoring cần được xác minh trong môi trường có thẩm quyền. Không suy ra chúng chỉ từ sơ đồ hoặc source code.
- Sơ đồ Mermaid bên dưới được nhúng trực tiếp; tài liệu không phụ thuộc ảnh cục bộ.

## 1. Tổng quan kiến trúc

My Blog là website Next.js được host trên Azure Static Web Apps (SWA). Người đọc truy cập qua HTTPS tại [doduckhanhnguyen.com](https://doduckhanhnguyen.com). Giao diện chạy trong browser; các Next.js Route Handlers và tác vụ server-side xử lý API, xác thực và truy cập dữ liệu. Browser không kết nối trực tiếp tới SQL.

Blog sử dụng Azure SQL Database. Database cũng có các schema cho Health và Family; đây là dữ liệu có sẵn theo thông tin dự án, nhưng Health Dashboard và Family Tree chưa được trình bày như tính năng ứng dụng hoàn chỉnh. Không giả định ứng dụng hiện tại có quyền truy cập các schema này.

Quản trị viên đăng nhập bằng Microsoft Account qua Microsoft Entra ID và Auth.js. Ứng dụng kiểm tra quyền quản trị phía server. Source code cho thấy thiết kế xác thực và SQL; điều đó không chứng minh cấu hình hay quyền live giống hệt thiết kế.

GitHub Actions build và deploy ứng dụng tới Azure Static Web Apps. Việc deploy application không đồng nghĩa với việc thay đổi database schema; database changes là quy trình riêng.

## 2. Sơ đồ 1 — Hạ tầng Azure và các luồng chính

Đường liền thể hiện luồng runtime; đường nét đứt thể hiện deployment. Các hộp Azure là dịch vụ hạ tầng; domain, ứng dụng, schemas và bảng là thành phần logic, không phải tất cả đều là Azure resources riêng.

```mermaid
flowchart TB
  subgraph people["Người dùng"]
    visitor["Public visitor"]
    admin["Site administrator"]
  end

  domain["Custom domain<br/>doduckhanhnguyen.com · HTTPS"]
  subgraph github["GitHub"]
    repo["My Blog source repository"]
    actions["GitHub Actions<br/>Build and deploy workflow"]
    repo -.->|"Source change / configured trigger"| actions
  end

  subgraph azure["Microsoft Azure"]
    subgraph swa["Azure Static Web Apps · Free plan (project-reported)"]
      web["Next.js frontend<br/>Public Blog and Admin UI"]
      server["Next.js server-side handlers<br/>APIs and data access"]
      authjs["Auth.js<br/>Session and Admin authorization"]
      web -->|"Same-origin HTTPS/API request"| server
      server -->|"Session / authorization check"| authjs
    end
    subgraph sql["Azure SQL"]
      db["One Azure SQL Database<br/>logical server and database names omitted"]
      blog["blog schema<br/>posts and published Blog content"]
      health["health schema<br/>daily metrics data"]
      genealogy["genealogy schema<br/>individual, family and child-order data"]
      db --- blog
      db --- health
      db --- genealogy
    end
  end

  entra["Microsoft Entra ID<br/>Microsoft Account sign-in"]
  visitor -->|"HTTPS"| domain
  admin -->|"HTTPS"| domain
  domain --> swa
  actions -.->|"Application build / deployment"| swa
  server <-->|"OIDC sign-in callback"| entra
  server -->|"Server-side SQL over TLS<br/>configured application identities"| db
  classDef azure fill:#eaf5ff,stroke:#0078d4,color:#102a43,stroke-width:2px;
  classDef external fill:#f3f2f1,stroke:#605e5c,color:#323130;
  classDef data fill:#fff,stroke:#0078d4,color:#102a43;
  class swa,web,server,authjs,db azure;
  class visitor,admin,domain,repo,actions,entra external;
  class blog,health,genealogy data;
```

Sơ đồ thể hiện các thành phần đã biết ở mức khái quát. Nó không xác nhận firewall rules, network topology, database grants, resource locations, tenant configuration hay deployment status. Không giả định có App Service, Functions, Key Vault hoặc monitoring resource độc lập.

## 3. Frontend

- **Next.js App Router** cung cấp giao diện và điều hướng.
- **Public Blog** hiển thị danh sách và bài viết; trang client lấy dữ liệu qua API cùng origin.
- **Admin UI** cung cấp giao diện quản lý Blog; UI gọi API server-side và không phải lớp authorization duy nhất.
- Browser đảm nhiệm hiển thị, tương tác và các hoạt động client-side. SQL credentials và truy vấn database thuộc phần server-side.
- Không khẳng định mọi route là static, SSR hay dynamic. Build output, cache behavior và cách SWA chạy từng route cần kiểm chứng từ artifact/deployment thực tế.

## 4. Backend và request flow

Các Route Handlers phía server tiếp nhận yêu cầu, kiểm tra dữ liệu và quyền truy cập, sau đó dùng repository/client SQL để đọc hoặc cập nhật Blog. Chi tiết dưới đây phản ánh thiết kế ứng dụng, không phải kiểm chứng runtime:

- **Public read:** lấy nội dung đã xuất bản qua luồng đọc dành cho public. View và quyền truy cập thực tế phải được xác minh trong database.
- **Admin CRUD:** các API hỗ trợ đọc, tạo, cập nhật, publish/unpublish và xóa bài viết. Authorization được kiểm tra server-side.
- **SQL access:** server sử dụng các application identities tách biệt cho public read và admin writes theo cấu hình source. Tên principals và thông tin xác thực không được công bố ở đây. Quyền thực tế cần kiểm tra, gồm quyền trực tiếp, quyền kế thừa và quyền `PUBLIC`.
- Kết nối SQL sử dụng TLS theo thiết kế source. Không có browser-to-database connection.
- Không mô tả Server Actions như một phần đã xác minh của Blog backend; phần backend được biết ở đây dựa trên Route Handlers.

### Sơ đồ 2 — Frontend → Backend → Database

```mermaid
flowchart LR
  subgraph browser["Browser"]
    public["Public Blog UI"]
    admin["Admin UI"]
  end
  subgraph app["Azure Static Web Apps · Next.js"]
    publicApi["Public Route Handlers"]
    adminApi["Admin Route Handlers"]
    auth["Auth.js session and<br/>server-side authorization"]
    repository["Posts repository<br/>SQL client"]
    admin -->|"Authenticated request"| adminApi
    adminApi --> auth
    auth --> repository
    publicApi --> repository
  end
  database["Azure SQL<br/>blog schema"]
  public -->|"HTTPS / same-origin API"| publicApi
  repository -->|"Server-side TLS<br/>public read / admin write identities"| database
```

## 5. Database

Toàn bộ các schema dưới đây thuộc cùng một Azure SQL Database theo thông tin dự án. Tên logical server và database được lược bỏ.

| Schema | Bảng / nội dung | Vai trò và tình trạng |
|---|---|---|
| `blog` | `posts` | Bài viết Blog; chức năng Blog đang hoạt động theo thông tin dự án. |
| `blog` | `published_posts` | View dự kiến/dùng cho luồng public theo source; định nghĩa và quyền live cần xác minh. |
| `health` | `daily_metrics` | Dữ liệu metrics theo ngày; Health Dashboard là tính năng dự kiến. |
| `genealogy` | `individuals` | Dữ liệu cá nhân trong mô hình gia đình; Family Tree là tính năng dự kiến. |
| `genealogy` | `families` | Dữ liệu gia đình và tham chiếu spouse theo thiết kế. |
| `genealogy` | `family_children` | Dữ liệu con và thứ tự theo thiết kế. |

Quan hệ giữa các bảng genealogy được mô tả trong thiết kế schema của repository, không xác nhận foreign keys hoặc tính toàn vẹn dữ liệu live. Không công bố số lượng bản ghi hay nội dung Health/Family. Các schema này có thể chứa dữ liệu nhạy cảm; không mở API hoặc cấp quyền mới nếu chưa có review về quyền, authorization và privacy.

## 6. Xác thực và bảo mật

1. Quản trị viên bắt đầu đăng nhập từ giao diện Admin.
2. Auth.js chuyển luồng đăng nhập Microsoft tới Microsoft Entra ID.
3. Entra ID trả kết quả về callback của website trên domain công khai.
4. Auth.js quản lý session; ứng dụng kiểm tra danh tính được phép ở phía server trước thao tác Admin.

Source code được mô tả là dùng session JWT và allowlist Admin dựa trên OIDC subject. Cấu hình live, thời hạn session, account type, redirect URI và credential expiry chưa được xác minh. Không đưa subject, email riêng tư, client secret, token hay session value vào tài liệu.

Các nguyên tắc vận hành:

- Chỉ sử dụng HTTPS cho website và callback.
- Giữ Auth.js và SQL credentials trong cấu hình server-side được bảo vệ; không đưa giá trị vào source code, browser, log hoặc tài liệu.
- SQL permissions và ứng dụng authorization là hai lớp riêng. Xác nhận effective permissions trước khi kết luận dữ liệu Health/Family không thể truy cập.
- Kiểm tra cấu hình domain, callback, cookies và security headers trên deployment thực tế.
- Azure RBAC quản lý Azure resources không tự động đồng nghĩa với quyền truy vấn dữ liệu SQL.

## 7. GitHub Actions và deployment

```mermaid
flowchart LR
  developer["Developer"] --> repo["GitHub source repository"]
  repo -->|"Configured push / PR events"| workflow["GitHub Actions"]
  workflow -->|"Build and deploy application"| swa["Azure Static Web Apps"]
  swa --> domain["Public HTTPS domain"]
  swa -->|"Runtime data requests only"| sql["Azure SQL"]
  workflow -.->|"Does not itself imply schema migration"| sql
```

Workflow của dự án dùng GitHub Actions và Azure Static Web Apps deployment action. Branch/event triggers được cấu hình trong repository; hãy kiểm tra workflow trước khi push vì một số thay đổi có thể khởi chạy deployment. Không công bố deployment credential hoặc giá trị GitHub Secrets.

Application deployment, application settings và database schema changes là các hoạt động khác nhau. Không coi một workflow build/deploy là migration database trừ khi workflow đó đã được kiểm tra và xác nhận rõ ràng.

## 8. Runtime, serverless SQL và chi phí

- **Static Web Apps:** availability của hosting độc lập với trạng thái Azure SQL; nếu database không sẵn sàng, phần cần dữ liệu có thể chậm hoặc lỗi.
- **Server-side cold start:** runtime phía server có thể có độ trễ riêng; cần đo từ môi trường thực tế.
- **SQL serverless pause/resume:** tùy cấu hình và điều kiện idle, database có thể tạm ngừng và tự resume khi có yêu cầu. Resume có thể gây trễ hoặc lỗi kết nối tạm thời; ứng dụng cần xử lý lỗi transient có giới hạn, tránh retry mù thao tác ghi.
- **Free allowance:** dự án có cấu hình free offer theo thông tin được cung cấp. Mức sử dụng, giới hạn, hành vi khi hết allowance và chi phí thực tế cần xác minh trong Azure Portal; không dựa vào tài liệu này như báo giá hoặc cam kết.
- Nếu website không được dùng trong thời gian dài, SQL có thể pause nhưng điều này không đảm bảo rằng nó sẽ tiếp tục pause: kết nối, tác vụ nền hoặc thao tác quản trị có thể đánh thức database. Domain, subscription, backups và chính sách lưu giữ dữ liệu cần được quản lý riêng.

## 9. Azure resource inventory ở mức công khai

| Dịch vụ / thành phần | Vai trò | Trạng thái mô tả |
|---|---|---|
| Azure Static Web Apps | Hosting website Next.js; gói Free theo thông tin dự án | Website được báo cáo đang hoạt động |
| Azure SQL logical server và database | Lưu dữ liệu Blog cùng các schema Health/Family trong một database | Tên resource, cấu hình chính xác và tình trạng live được lược bỏ/chưa xác minh |
| Microsoft Entra ID | Nhà cung cấp danh tính cho Microsoft sign-in | Registration và tenant-specific settings chưa xác minh |
| Custom domain | Điểm truy cập HTTPS công khai | Domain được dự án cung cấp; DNS/certificate live cần xác minh |
| GitHub Actions | Build và deploy ứng dụng lên Static Web Apps | Trigger và trạng thái gần nhất cần kiểm tra trong workflow |

Azure SQL users/roles, GitHub credentials, application settings và schemas là các cấu hình hoặc đối tượng logic, không phải tất cả đều là Azure resources độc lập. Tài liệu công khai này cố ý không liệt kê tên principal hay resource cụ thể.

## 10. Hiện tại và hướng phát triển

| Hiện có theo thông tin dự án | Dự kiến, chưa khẳng định đã hoàn thành |
|---|---|
| Public Blog | Health Dashboard frontend/backend |
| Admin Blog và Microsoft sign-in qua Auth.js | Family Tree frontend/backend |
| Azure Static Web Apps hosting | Authorization và quyền database cho các tính năng Health/Family |
| Blog data và các schema Health/Family trong cùng Azure SQL database | API, chính sách hiển thị và kiểm soát riêng cho dữ liệu Health/Family |

## 11. Rủi ro và vận hành

- Theo dõi SQL pause/resume, lỗi kết nối transient và khả năng phục hồi của request.
- Theo dõi mức sử dụng free offer và các chi phí ngoài allowance.
- Duy trì domain, DNS, certificate và callback URI.
- Theo dõi credential expiry và kiểm thử sign-in sau thay đổi cấu hình.
- Xác minh backup retention, redundancy và quy trình restore; không suy ra khả năng khôi phục chỉ từ SKU.
- Theo dõi GitHub Actions và deployment logs; không ghi secrets vào log.
- Xác minh SQL grants, Admin allowlist, network rules và quyền kế thừa.
- Không ghi hoặc xuất bản dữ liệu Health/Family nếu chưa có yêu cầu, kiểm soát truy cập và đánh giá privacy phù hợp.
- Không giả định có Application Insights, Azure Monitor alerts hay dịch vụ logging khác nếu chưa xác nhận resource/configuration.

## 12. Tóm tắt

### Dành cho người không chuyên

My Blog chạy trên Azure Static Web Apps và lưu dữ liệu Blog trong Azure SQL. Người đọc xem nội dung qua website; quản trị viên đăng nhập bằng Microsoft để quản lý bài viết. GitHub Actions đưa các thay đổi ứng dụng lên Azure. Database cũng chứa dữ liệu Health và Family, nhưng các tính năng tương ứng chưa được mô tả như đã hoàn thiện.

### Dành cho developer

Browser gọi các same-origin Next.js Route Handlers. Server kiểm tra session và quyền Admin, sau đó posts repository truy cập Azure SQL qua các cấu hình application identities server-side. GitHub Actions triển khai ứng dụng; database schema lifecycle cần quy trình riêng. Source code không chứng minh deployment artifact, effective SQL grants hoặc Azure settings live khớp thiết kế.

### Cần xác minh trong môi trường vận hành

1. Commit/artifact đang được phục vụ và SWA runtime/route behavior.
2. Domain binding, DNS, certificate và Entra redirect/callback settings.
3. Effective SQL permissions, đặc biệt quyền với schema Health và Genealogy.
4. SQL serverless configuration, pause/resume, allowance và exhaustion behavior.
5. Backup retention, restore procedure, network/firewall policy và monitoring.
6. GitHub Actions triggers, environment bindings và deployment status.

### Tài liệu tham khảo

- [Microsoft Learn — Azure Static Web Apps: hybrid Next.js](https://learn.microsoft.com/en-us/azure/static-web-apps/deploy-nextjs-hybrid)
- [Microsoft Learn — Azure SQL serverless overview](https://learn.microsoft.com/en-us/azure/azure-sql/database/serverless-tier-overview?view=azuresql)
- [Microsoft Learn — Azure SQL auto-pause and auto-resume](https://learn.microsoft.com/en-us/azure/azure-sql/database/serverless-tier-auto-pause-resume?view=azuresql)
- [Microsoft Learn — Azure SQL Database free tier](https://learn.microsoft.com/en-us/azure/azure-sql/database/free-tier?view=azuresql)
