const translations = {
  en: {
    home: 'Home',
    resources: 'Resources',
    quizzes: 'Workshop Quizzes',
    blog: 'Blog',
    about: 'About',
    contact: 'Contact',
    search: 'Search',
    searchPlaceholder: 'Search course code (e.g. 8601), assignments, books, quizzes...',
    login: 'Login',
    register: 'Register',
    profile: 'My Profile',
    adminPanel: 'Admin Panel',
    logout: 'Logout',
    whatWeOffer: 'What We Offer',
    latestUploads: 'Latest Uploads',
    featuredQuizzes: 'Featured Workshop Quizzes',
    latestBlogPosts: 'Latest Blog Posts',
    recentComments: 'Community Discussion',
    downloadNow: 'Download File',
    viewDetails: 'View Details',
    attemptQuiz: 'Start Quiz',
    readMore: 'Read More',
    allPrograms: 'All Programs',
    allSemesters: 'All Semesters',
    newest: 'Newest First',
    mostDownloaded: 'Most Downloaded',
    noResults: 'No matching items found.',
    darkMode: 'Toggle Dark Mode',
    langSwitch: 'اردو',
  },
  ur: {
    home: 'ہوم',
    resources: 'تعلیمی مواد',
    quizzes: 'ورکشاپ کوئز',
    blog: 'بلاگ',
    about: 'ہمارے بارے میں',
    contact: 'رابطہ',
    search: 'تلاش کریں',
    searchPlaceholder: 'کورس کوڈ (مثلاً 8601)، اسائنمنٹ، کتاب یا کوئز تلاش کریں...',
    login: 'لاگ ان',
    register: 'رجسٹر',
    profile: 'میری پروفائل',
    adminPanel: 'ایڈمن پینل',
    logout: 'لاگ آؤٹ',
    whatWeOffer: 'ہماری تعلیمی خدمات',
    latestUploads: 'تازہ ترین اپ لوڈز',
    featuredQuizzes: 'نمایاں ورکشاپ کوئز',
    latestBlogPosts: 'تازہ ترین بلاگ پوسٹس',
    recentComments: 'طلبہ کے تبصرے',
    downloadNow: 'فائل ڈاؤن لوڈ کریں',
    viewDetails: 'تفصیل دیکھیں',
    attemptQuiz: 'کوئز شروع کریں',
    readMore: 'مزید پڑھیں',
    allPrograms: 'تمام پروگرامز',
    allSemesters: 'تمام سمسٹرز',
    newest: 'تازہ ترین',
    mostDownloaded: 'سب سے زیادہ ڈاؤن لوڈ',
    noResults: 'کوئی نتیجہ نہیں ملا۔',
    darkMode: 'ڈارک موڈ تبدیل کریں',
    langSwitch: 'EN',
  },
};

const URDU_REGEX = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;

function hasUrduScript(text) {
  return Boolean(text && URDU_REGEX.test(String(text)));
}

function getTranslator(lang = 'en') {
  const dict = translations[lang] || translations.en;
  return (key) => dict[key] || translations.en[key] || key;
}

module.exports = { translations, hasUrduScript, getTranslator };
