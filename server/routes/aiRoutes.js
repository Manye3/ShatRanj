const router = require('express').Router();
const { suggestMove, getPersonalities } = require('../controllers/aiController');
const { limit } = require('../middleware/limits');

const compute = limit(24, 60000);
router.post('/move', compute, suggestMove);
router.get('/personalities', getPersonalities);
router.post('/personality/chat', limit(50, 60000), (req, res) => req.app.locals.ai.chat(req, res));
router.post('/coach/explain', compute, (req, res) => req.app.locals.ai.explain(req, res));

module.exports = router;
