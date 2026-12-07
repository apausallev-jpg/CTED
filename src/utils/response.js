// ============================================================
// src/utils/response.js
// Mirrors: jsonResponse() in db_connection.php
// ============================================================
'use strict';

/**
 * Send a JSON response and end the Express response cycle.
 * Mirrors PHP's jsonResponse(array $data, int $status).
 *
 * @param {import('express').Response} res
 * @param {object} data
 * @param {number} status
 */
function jsonResponse(res, data, status = 200) {
  res.status(status).json(data);
}

module.exports = { jsonResponse };
