// Public settings only. Never include Google passwords, client secrets or recording keys.
window.PORTAL_CONFIG = Object.freeze({
  // Set a fresh random code's SHA-256 digest and the next cutoff together.
  invite: Object.freeze({
    digest: '1242e9fc4f5a6ce329c595a0a5c1f11e5df76ebaf678619c41bdc081ca718db9',
    nextRotation: '2027-07-01T00:00:00+09:00'
  }),
  oauthClientId: '906482624083-oo5qori8k0cmhnbtrvff6o5bcklfhcto.apps.googleusercontent.com',
  adminEmails: Object.freeze([
    'sshs29hanul@naver.com'
  ])
});
