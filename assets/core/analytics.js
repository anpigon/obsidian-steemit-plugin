// Visit statistics with Google Analytics 4. Nothing is loaded without an ID or on another host.
const MEASUREMENT_ID = 'G-H3R06HJGMB';
const HOST = 'anpigon.github.io';
// The blog on the same host uses the same property.
const SITE = 'obsidian-steemit-plugin';

const linkKind = ({ protocol, hostname }) => {
  if (protocol === 'obsidian:') return 'add_to_obsidian';
  return { 'community.obsidian.md': 'community_directory', 'github.com': 'github' }[hostname];
};

function linkPlace(link) {
  const part = link.closest('header, footer, section');
  if (!part) return 'page';
  if (part.id) return part.id;
  if (part.matches('.hero')) return 'hero';
  return part.matches('.end') ? 'end' : part.localName;
}

function start() {
  window.dataLayer = window.dataLayer || [];
  function gtag() {
    window.dataLayer.push(arguments); // gtag.js reads the arguments object, not an array.
  }
  gtag('consent', 'default', { ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });
  gtag('js', new Date());
  gtag('config', MEASUREMENT_ID, {
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
    site: SITE,
  });

  const script = document.createElement('script');
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${MEASUREMENT_ID}`;
  document.head.append(script);

  document.addEventListener('click', event => {
    const link = event.target.closest?.('a[href]');
    const kind = link && linkKind(link);
    if (kind) gtag('event', 'site_link_click', { link_kind: kind, link_place: linkPlace(link), site: SITE });
  });

  document.querySelectorAll('[data-analytics-notice]').forEach(notice => (notice.hidden = false));
}

if (/^G-[A-Z0-9]{10}$/.test(MEASUREMENT_ID) && location.hostname === HOST) start();
