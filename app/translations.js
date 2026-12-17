export const translations = {
  vi: {
    nav: { Home: "Trang chủ", Blog: "Bài viết", About: "Giới thiệu" },
    familyTree: {
      title: "Cây gia đình", subtitle: "Gia phả", preview: "Bản xem thử",
      familyView: "Chế độ gia đình", peopleCount: "{shown} trên {total} người",
      generations: "Thế hệ", visibleGenerations: "Các thế hệ hiển thị", all: "Tất cả",
      search: "Tìm người", searchPlaceholder: "Tìm một người...", searchResults: "Kết quả tìm kiếm",
      noPeople: "Không tìm thấy người nào", personDetails: "Thông tin cá nhân",
      selectedPerson: "Người được chọn", facts: "Thông tin", born: "Năm sinh", died: "Năm mất",
      unknown: "Không rõ", immediateFamily: "Gia đình trực hệ", parents: "Cha mẹ",
      partners: "Vợ/chồng", children: "Con", notRecorded: "Chưa có thông tin",
      viewPerson: "Xem {name}", missingPerson: "Không tìm thấy người được chọn trong cây gia đình.",
      interactive: "Cây gia đình tương tác", layoutError: "Không thể sắp xếp cây gia đình.",
      loading: "Đang sắp xếp cây gia đình…", navigation: "Điều hướng cây",
      center: "Đưa người được chọn vào giữa", fit: "Hiển thị toàn bộ cây",
      zoomIn: "Phóng to", zoomOut: "Thu nhỏ",
      demoNote: "Tất cả mọi người và hình ảnh trong bản xem thử này đều là hư cấu.",
      requestAccess: "Yêu cầu quyền truy cập", requestPreview: "Yêu cầu quyền truy cập cây",
      contactPrompt: "Liên hệ trực tiếp với chủ trang để yêu cầu mật khẩu.",
      password: "Mật khẩu", unlock: "Mở cây gia đình", wrongPassword: "Mật khẩu không đúng.",
      unlockError: "Không thể mở cây gia đình. Vui lòng thử lại sau.",
      loadError: "Không thể tải cây gia đình. Vui lòng thử lại sau.",
      adminTitle: "Quyền truy cập cây gia đình", adminBack: "← Trang quản trị",
      configured: "Đã thiết lập mật khẩu.", notConfigured: "Chưa thiết lập mật khẩu.",
      newPassword: "Mật khẩu xem mới", changePassword: "Đổi mật khẩu",
      setPassword: "Thiết lập mật khẩu", passwordHint: "Sử dụng ít nhất 16 ký tự.",
      statusError: "Không thể tải trạng thái bảo mật.",
      bootstrapUnavailable: "Chưa cấu hình tài khoản khởi tạo bảo mật. Liên hệ quản trị viên để thiết lập mật khẩu ban đầu.",
      passwordSaved: "Đã lưu mật khẩu. Các phiên truy cập trước không còn hiệu lực.",
      passwordError: "Không thể lưu mật khẩu. Hãy kiểm tra phiên quản trị và thử lại.",
    },
    home: {
      subtitle: "Kỹ sư Giao thông, Logistics & Kỹ sư Dữ liệu",
      description: "Nơi chia sẻ sở thích, kinh nghiệm và góc nhìn cá nhân của tôi về đa dạng lĩnh vực. Hy vọng bạn thích nó...",
      readBlog: "Đọc bài viết",
      viewPortfolio: "Xem Portfolio",
      aboutTitle: "Giới thiệu",
      aboutText: "Tôi là một Kỹ sư Giao thông, Logistics & Kỹ sư Dữ liệu. Tôi đam mê Khoa học Dữ liệu, Công nghệ và Máy tính. Tôi quan tâm đến Thể thao và Sức khỏe.",
      featured: "Bài viết nổi bật",
      viewAll: "Xem tất cả"
    },
    blog: {
      title: "Bài viết",
      subtitle: "Góc nhỏ chia sẻ suy nghĩ của tôi về mọi khía cạnh của thế giới xung quanh.",
      searchPlh: "Tìm kiếm bài viết...",
      noFound: "Không tìm thấy bài viết nào khớp với tiêu chí.",
      categories: ["Tất cả", "Cuộc sống", "Phân tích Dữ liệu", "Khoa học"]
    },
    about: {
      title: "Giới thiệu",
      connect: "Liên kết với tôi"
    },
    posts: [
      {
        title: "Bảng điều khiển dữ liệu sức khỏe từ việc theo dõi hàng ngày bằng ứng dụng điện thoại và đồng hồ",
        date: "16 Tháng 3 2026",
        category: "Phân tích Dữ liệu",
        excerpt: "Tôi đã sử dụng ứng dụng di động và đồng hồ để theo dõi dữ liệu sức khỏe của mình trong vài năm qua. Tôi quyết định tạo một bảng điều khiển để trực quan hóa dữ liệu sức khỏe của mình...",
        slug: "health-data-dashboard",
        dateISO: "2026-03-16",
        content: [
          "Dữ liệu sức khỏe luôn là một chủ đề tôi dành nhiều sự quan tâm. Việc theo dõi nhịp tim ổn định, bước chân di chuyển mỗi ngày và thời lượng giấc ngủ sâu giúp tôi hiểu rõ hơn về đồng hồ sinh học của cơ thể mình.",
          "Sau khoảng hơn 2 năm tích lũy dữ liệu thông qua Apple Health và Strava, tôi quyết định không để chúng nằm yên trong bộ nhớ điện thoại nữa. Một Dashboard trực quan bằng Tableau/PowerBI ra đời giúp gắn kết các chỉ số rời rạc lại thành một bức tranh tổng thể.",
          "Bài viết này bao gồm: Cách tôi xuất dữ liệu CSV/JSON tự động bằng lệnh Python, cấu trúc cơ sở dữ liệu xử lý nhẹ nhàng, và phác thảo layout thiết kế tối giản dễ đọc nhất cho các trend chỉ số tim mạch lúc nghỉ ngơi."
        ]
      },
      {
        title: "Cây gia phả của tôi",
        date: "15 Tháng 3 2026",
        category: "Cuộc sống",
        excerpt: "Tôi đã sử dụng trang web Heritage để xây dựng cây gia phả của mình. Tôi quyết định tạo một bảng điều khiển để trực quan hóa cây gia phả của mình...",
        slug: "my-family-tree",
        dateISO: "2026-03-15",
        content: [
          "Gia đình và nguồn cội là tài sản tinh thần vô giá đối với tôi. Càng trưởng thành, tôi càng muốn ghi nhớ và lưu giữ lịch sử các thế hệ để chia sẻ lại cho con cháu sau này.",
          "Sử dụng nền tảng MyHeritage, tôi đã kết nối được hơn 4 thế hệ trong dòng họ. Tuy nhiên, giao diện mặc định đôi khi khó để nhìn rõ toàn cảnh các nhánh gia đình lồng ghép đan xen.",
          "Để cải thiện, tôi đã xuất bản ghi GEDCOM và viết một ứng dụng Javascript nhỏ sử dụng GoJS để bóc tách nó thành sơ đồ tương tác. Bạn có thể kéo thả, zoom, và đổi màu theo giới tính hoặc theo các thế hệ dễ dàng!"
        ]
      },
      {
        title: "Một câu chuyện ngắn về cuộc đời tôi",
        date: "10 Tháng 3 2026",
        category: "Cuộc sống",
        excerpt: "Đây là một câu chuyện ngắn về cuộc đời tôi với many ups and downs. Hy vọng bạn sẽ thích nó...",
        slug: "story-about-life",
        dateISO: "2026-03-10",
        content: [
          "Cuộc đời là một hành trình dài của những sự lựa chọn. Từ lúc bước chân vào ngành Logistics, tôi đã luôn tự hỏi làm thế nào để tối ưu hóa những luồng hàng hóa rời rạc bằng sức mạnh của những dòng lệnh?",
          "Nó không phải là một con đường trải đầy hoa hồng. Có những đêm thức trắng sửa bug code, những chuyến hàng bị chậm trễ ngoài cảng, và sự cân bằng vất vả giữa công việc của một Kỹ sư Giao thông cùng Đam mê số hóa dữ liệu.",
          "Câu chuyện này là những mảnh ghép nhỏ về những thất bại tôi đã gặp, cùng những bài học đáng nhớ giúp tôi định hình tư duy logic và kỹ năng phân tích thực tế như ngày hôm nay."
        ]
      }
    ]
  },
  en: {
    nav: { Home: "Home", Blog: "Blog", About: "About" },
    familyTree: {
      title: "Family Tree", subtitle: "Genealogy", preview: "Synthetic preview",
      familyView: "Family view", peopleCount: "{shown} of {total} people",
      generations: "Generations", visibleGenerations: "Visible generations", all: "All",
      search: "Search people", searchPlaceholder: "Find a person...", searchResults: "Search results",
      noPeople: "No people found", personDetails: "Person details",
      selectedPerson: "Selected person", facts: "Facts", born: "Born", died: "Died",
      unknown: "Unknown", immediateFamily: "Immediate family", parents: "Parents",
      partners: "Partners", children: "Children", notRecorded: "Not recorded",
      viewPerson: "View {name}", missingPerson: "The selected person is not in the family graph.",
      interactive: "Interactive family tree", layoutError: "Unable to lay out the family tree.",
      loading: "Laying out the family tree…", navigation: "Tree navigation",
      center: "Center selected person", fit: "Fit tree", zoomIn: "Zoom in", zoomOut: "Zoom out",
      demoNote: "All people and photos in this preview are fictional.",
      requestAccess: "Request access", requestPreview: "Request tree access",
      contactPrompt: "Contact the owner directly to request the password.",
      password: "Password", unlock: "Unlock family tree", wrongPassword: "Incorrect password.",
      unlockError: "Unable to open the family tree. Please try again later.",
      loadError: "Unable to load the family tree. Please try again later.",
      adminTitle: "Family tree access", adminBack: "← Admin Dashboard",
      configured: "Password configured.", notConfigured: "Password not configured.",
      newPassword: "New viewing password", changePassword: "Change password",
      setPassword: "Set password", passwordHint: "Use at least 16 characters.",
      statusError: "Unable to load security status.",
      bootstrapUnavailable: "Security bootstrap credentials are not configured. Contact the administrator to set the initial password.",
      passwordSaved: "Password saved. Previous sessions are no longer valid.",
      passwordError: "Password could not be saved. Check your admin session and try again.",
    },
    home: {
      subtitle: "Transportation, Logistics & Data Engineer",
      description: "Here is a place where I shared my interests, experiences, and thoughts on various topics. I hope you enjoy it...",
      readBlog: "Read Blog",
      viewPortfolio: "View Portfolio",
      aboutTitle: "About Me",
      aboutText: "I am a Transportation, Logistics & Data Engineer. I am passionate about Data Science, Computer Science and Technology. I have a strong interest in Sports and Health Science.",
      featured: "Featured Posts",
      viewAll: "View all"
    },
    blog: {
      title: "Blog",
      subtitle: "A little corner for sharing my thoughts in every aspect of the surrounding world.",
      searchPlh: "Search articles...",
      noFound: "No posts found matching your criteria.",
      categories: ["All", "Life", "Data Analysis", "Science"]
    },
    about: {
      title: "About",
      connect: "Connect with Me"
    },
    posts: [
      {
        title: "Dashboard for my health data from daily tracking by mobile app and watch",
        date: "16 March 2026",
        category: "Data Analysis",
        excerpt: "I have been using mobile app and watch to track my health data for a few years. I decided to create a dashboard to visualize my health data...",
        slug: "health-data-dashboard",
        dateISO: "2026-03-16",
        content: [
          "Health tracking has always been highly relevant to me. Monitoring stable heart rates, tracking steps daily, and analyzing deep sleep durations helps me figure out biological clocks easier.",
          "After roughly 2 years of collecting details via Apple Health or Strava nodes setups, I decided that those metrics shouldn't just stay sleeping inside memory. A Dashboard using visual setups binds absolute accurate standings smoothly into one complete canvas view.",
          "This article covers: Methods targeting automated JSON/CSV lookups scripts, lightweight storage structuring for rapid processing buffers, and minimal card dashboard shapes setups lookups flawlessly."
        ]
      },
      {
        title: "My family tree",
        date: "15 March 2026",
        category: "Life",
        excerpt: "I have been using Heritage website to build my family tree. I decided to create a dashboard to visualize my family tree...",
        slug: "my-family-tree",
        dateISO: "2026-03-15",
        content: [
          "Family roots and anchors are priceless mental wealth for me. Growing up triggers intent to remember the history nodes flawlessly to ensure descendants understand lineage smoother.",
          "Utilizing MyHeritage, I was able to connect more than 4 generations under node structures. However, default dashboards setups sometimes make it difficult to visualize expanding branches together.",
          "To improve this, I exported a GEDCOM list and wrote a layout using GoJS to bundle interactive canvas panels flawlessly. You can drag, zoom, and color-code by genders or steps absolute flawlessly with standard triggers."
        ]
      },
      {
        title: "A short story about my life",
        date: "10 March 2026",
        category: "Life",
        excerpt: "This is a short story about my life with many ups and downs. I hope you enjoy it...",
        slug: "story-about-life",
        dateISO: "2026-03-10",
        content: [
          "Life is a long sequence of choices. Since stepping into the Logistics industry offset, I’ve always wondered how to optimize decoupled transport threads with the sheer speed of code loops nodes.",
          "It has never been a soft bed of roses. There are sleepless nights debug logs debugging setups configs, port congestion absolute blockers failures, and struggling to balance continuous operations engineering with data automation passion buffers.",
          "This story is a small collection of failures encountered setups standing, and lessons that ultimately shaped my analytics mind into resolving real-world setups flawless offsets standing."
        ]
      }
    ]
  }
};
