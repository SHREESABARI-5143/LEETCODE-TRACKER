const jwt = require('jsonwebtoken');
const pool = require('../config/db');

const JWT_SECRET = process.env.JWT_SECRET || 'leetcode-tracker-super-jwt-secret-key-2026-prod-grade';
const JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || 'leetcode-tracker-refresh-jwt-secret-key-2026-prod-grade';

const authenticateToken=require('../platform/access').gate('paid');

function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    const normalizedRole = req.user.role.toUpperCase();
    const normalizedAllowed = allowedRoles.map(r => r.toUpperCase());

    if (!normalizedAllowed.includes(normalizedRole)) {
      return res.status(403).json({ 
        error: `Access forbidden for role '${req.user.role}'. Required: ${allowedRoles.join(' or ')}.` 
      });
    }

    next();
  };
}

module.exports = {
  authenticateToken,
  requireRole,
  JWT_SECRET,
  JWT_REFRESH_SECRET
};

// Trigger nodemon restart
