const { env } = require('../config/env');
const { getSupabaseAdmin } = require('../config/supabase');
const { RESOURCE_CATEGORIES } = require('../config/constants');
const cache = require('../utils/cache');

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

async function generateSitemapXml(baseUrl = env.APP_URL) {
  const cached = cache.get('sitemap:xml');
  if (cached) return cached;

  const cleanBase = (baseUrl || env.APP_URL).replace(/\/+$/, '');
  const urls = [
    { loc: `${cleanBase}/`, priority: '1.0', changefreq: 'daily' },
    { loc: `${cleanBase}/quizzes`, priority: '0.9', changefreq: 'daily' },
    { loc: `${cleanBase}/blog`, priority: '0.8', changefreq: 'daily' },
    { loc: `${cleanBase}/tools/cover-page`, priority: '0.7', changefreq: 'monthly' },
    { loc: `${cleanBase}/tools/gpa-calculator`, priority: '0.7', changefreq: 'monthly' },
    { loc: `${cleanBase}/requests`, priority: '0.7', changefreq: 'daily' },
    { loc: `${cleanBase}/search`, priority: '0.6', changefreq: 'weekly' },
    { loc: `${cleanBase}/about`, priority: '0.5', changefreq: 'monthly' },
    { loc: `${cleanBase}/contact`, priority: '0.5', changefreq: 'monthly' },
  ];

  for (const cat of RESOURCE_CATEGORIES) {
    urls.push({ loc: `${cleanBase}/resources/${cat.slug}`, priority: '0.9', changefreq: 'daily' });
  }

  try {
    const admin = getSupabaseAdmin();
    const [{ data: resources }, { data: quizzes }, { data: posts }, { data: pages }, { data: programs }] = await Promise.all([
      admin.from('resources').select('slug, course_code, updated_at').eq('status', 'published').order('updated_at', { ascending: false }).limit(5000),
      admin.from('quizzes').select('slug, course_code, updated_at').eq('status', 'published').order('updated_at', { ascending: false }).limit(2000),
      admin.from('posts').select('slug, updated_at').eq('status', 'published').order('updated_at', { ascending: false }).limit(2000),
      admin.from('pages').select('slug, updated_at').eq('status', 'published').limit(200),
      admin.from('programs').select('slug').limit(100),
    ]);

    const courseCodes = new Set();
    for (const r of resources || []) {
      urls.push({ loc: `${cleanBase}/resource/${r.slug}`, lastmod: r.updated_at, priority: '0.8', changefreq: 'weekly' });
      if (r.course_code) courseCodes.add(r.course_code.toUpperCase());
    }
    for (const qz of quizzes || []) {
      urls.push({ loc: `${cleanBase}/quiz/${qz.slug}`, lastmod: qz.updated_at, priority: '0.8', changefreq: 'weekly' });
      if (qz.course_code) courseCodes.add(qz.course_code.toUpperCase());
    }
    for (const code of courseCodes) {
      urls.push({ loc: `${cleanBase}/course/${encodeURIComponent(code)}`, priority: '0.85', changefreq: 'weekly' });
    }
    for (const pr of programs || []) {
      urls.push({ loc: `${cleanBase}/program/${pr.slug}`, priority: '0.85', changefreq: 'weekly' });
    }
    for (const p of posts || []) {
      urls.push({ loc: `${cleanBase}/blog/${p.slug}`, lastmod: p.updated_at, priority: '0.7', changefreq: 'weekly' });
    }
    for (const pg of pages || []) {
      if (!['about', 'contact'].includes(pg.slug)) {
        urls.push({ loc: `${cleanBase}/page/${pg.slug}`, lastmod: pg.updated_at, priority: '0.5', changefreq: 'monthly' });
      }
    }
  } catch {
    // Return static + category URLs if DB unavailable
  }

  const xmlItems = urls
    .map((u) => {
      const lastmodTag = u.lastmod ? `<lastmod>${new Date(u.lastmod).toISOString().split('T')[0]}</lastmod>` : '';
      return `  <url><loc>${escapeXml(u.loc)}</loc>${lastmodTag}<changefreq>${u.changefreq}</changefreq><priority>${u.priority}</priority></url>`;
    })
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${xmlItems}\n</urlset>`;
  return cache.set('sitemap:xml', xml, 10 * 60_000);
}

function buildBreadcrumbLd(items, baseUrl = env.APP_URL) {
  const cleanBase = (baseUrl || env.APP_URL).replace(/\/+$/, '');
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, idx) => ({
      '@type': 'ListItem',
      position: idx + 1,
      name: item.name,
      item: item.url.startsWith('http') ? item.url : `${cleanBase}${item.url}`,
    })),
  };
}

function buildResourceLd(resource, siteName, baseUrl = env.APP_URL) {
  const cleanBase = (baseUrl || env.APP_URL).replace(/\/+$/, '');
  return {
    '@context': 'https://schema.org',
    '@type': 'CreativeWork',
    name: resource.title,
    url: `${cleanBase}/resource/${resource.slug}`,
    learningResourceType: resource.category,
    educationalLevel: resource.level || resource.program?.name || 'Higher Education',
    datePublished: resource.created_at,
    dateModified: resource.updated_at || resource.created_at,
    isAccessibleForFree: true,
    publisher: {
      '@type': 'Organization',
      name: siteName || 'Study Hub',
    },
  };
}

function buildArticleLd(post, siteName, baseUrl = env.APP_URL) {
  const cleanBase = (baseUrl || env.APP_URL).replace(/\/+$/, '');
  return {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: post.meta_title || post.title,
    description: post.meta_description || post.excerpt || '',
    image: post.cover_url || undefined,
    datePublished: post.published_at || post.created_at,
    dateModified: post.updated_at || post.created_at,
    author: {
      '@type': 'Person',
      name: post.author?.full_name || siteName || 'Study Hub',
    },
    publisher: {
      '@type': 'Organization',
      name: siteName || 'Study Hub',
    },
    mainEntityOfPage: `${cleanBase}/blog/${post.slug}`,
  };
}

function buildCourseHubLd(code, siteName, baseUrl = env.APP_URL) {
  const cleanBase = (baseUrl || env.APP_URL).replace(/\/+$/, '');
  return {
    '@context': 'https://schema.org',
    '@type': 'Course',
    name: `Course Code ${code} — Solved Assignments, Books, Past Papers & Quizzes`,
    courseCode: code,
    url: `${cleanBase}/course/${encodeURIComponent(code)}`,
    isAccessibleForFree: true,
    provider: {
      '@type': 'Organization',
      name: siteName || 'Study Hub',
    },
  };
}

function buildFaqLd(faqs) {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faqs.map((f) => ({
      '@type': 'Question',
      name: f.q,
      acceptedAnswer: { '@type': 'Answer', text: f.a },
    })),
  };
}

module.exports = {
  generateSitemapXml,
  buildBreadcrumbLd,
  buildResourceLd,
  buildArticleLd,
  buildCourseHubLd,
  buildFaqLd,
};
