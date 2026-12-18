const express = require('express');
const controller = require('../controllers/analyticsController');

const router = express.Router();

router.get('/filters/options', controller.options);
router.get('/analytics/dashboard', controller.dashboard);
router.get('/analytics/summary', controller.summary);
router.get('/analytics/revenue-trend', controller.trend);
router.get('/analytics/outlets', controller.outlets);
router.get('/analytics/categories', controller.categories);
router.get('/analytics/items', controller.items);
router.get('/analytics/order-types', controller.orderTypes);
router.get('/analytics/settlements', controller.settlements);
router.get('/analytics/hourly', controller.hourly);

module.exports = router;
