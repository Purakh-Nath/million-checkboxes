function requireAuth(req, res, next) {
  if (req.session?.authenticated) return next();
  res.status(401).json({ error: "Authentication required" });
}

function optionalAuth(req, res, next) {
  // attaches user to req if available, but does not block
  req.user = req.session?.user || null;
  req.isAuthenticated = !!req.session?.authenticated;
  next();
}

module.exports = { requireAuth, optionalAuth };