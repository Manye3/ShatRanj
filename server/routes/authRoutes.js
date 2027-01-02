const router = require('express').Router();
const { register, login, logout, me } = require('../controllers/authController');
const { limit } = require('../middleware/limits');
// Keep the 16/minute refill rate while allowing a class to sign in together.
const credentials = limit(24, 90000);

router.post('/register', credentials, register);
router.post('/login', credentials, login);
router.post('/logout', logout);
router.get('/me', me);

module.exports = router;
