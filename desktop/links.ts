// Which links may leave the app, and only into the system browser: Google's sign-in page
// (Drive sync, Calendar add-on) and Duckbook's public privacy pages.
const ACCOUNTS = 'https://accounts.google.com'
const SITE = 'https://apps.meronlabs.com'
const SITE_PATH = '/duckbook'

// The site is a path on a shared host: only that exact path or paths below it may open. A
// percent sign in the path could hide a traversal once a server decodes it, so refuse those.
function siteLink(u: URL) {
  if (u.origin !== SITE || u.pathname.includes('%') || u.pathname.includes('\\')) return false
  return u.pathname === SITE_PATH || u.pathname.startsWith(`${SITE_PATH}/`)
}

export function opensOutside(url: string) {
  try {
    const u = new URL(url)
    if (u.protocol !== 'https:' || u.username || u.password) return false
    return u.origin === ACCOUNTS || siteLink(u)
  } catch {
    return false
  }
}
