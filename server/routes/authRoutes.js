const router = require('express').Router();
const { register, login, logout, me } = require('../controllers/authController');
const { limit } = require('../middleware/limits');
const credentials = limit(16, 60000);

router.post('/register', credentials, register);
router.post('/login', credentials, login);
router.post('/logout', logout);
router.get('/me', me);

module.exports = router;
