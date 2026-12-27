// Public settings only. Never include Google passwords, client secrets or recording keys.
window.PORTAL_CONFIG = Object.freeze({
  // Only publish SHA-256 digests. The next digest takes effect at nextRotation.
  invite: Object.freeze({
    currentDigest: '1242e9fc4f5a6ce329c595a0a5c1f11e5df76ebaf678619c41bdc081ca718db9',
    nextDigest: '42a56fceb905ae0a3f50fced238cd4bf95ab4d3b941686032b15dc06204d0ce0',
    nextRotation: '2027-07-01T00:00:00+09:00'
  }),
  oauthClientId: '906482624083-oo5qori8k0cmhnbtrvff6o5bcklfhcto.apps.googleusercontent.com',
  adminEmails: Object.freeze([
    'sshs29hanul@naver.com'
  ])
});
