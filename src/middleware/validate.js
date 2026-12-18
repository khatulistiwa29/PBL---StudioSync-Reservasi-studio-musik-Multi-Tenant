/**
 * Input validation helpers returning structured 400 Bad Request errors
 */

function isNonEmptyString(val, maxLen = 255) {
  return typeof val === 'string' && val.trim().length > 0 && val.trim().length <= maxLen;
}

function isValidEmail(email) {
  return typeof email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

function isValidSlug(slug) {
  return typeof slug === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug.trim()) && slug.trim().length >= 3 && slug.trim().length <= 60;
}

function isValidHexColor(color) {
  return typeof color === 'string' && /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(color.trim());
}

function sendValidationError(res, errors) {
  return res.status(400).json({
    message: errors[0]?.message || 'Input tidak valid',
    errors
  });
}

module.exports = {
  isNonEmptyString,
  isValidEmail,
  isValidSlug,
  isValidHexColor,
  sendValidationError
};
