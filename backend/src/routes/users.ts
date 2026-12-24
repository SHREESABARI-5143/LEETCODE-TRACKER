const express = require('express');
const router = express.Router();
const userController = require('../controllers/userController');
const { authenticateToken, requireRole } = require('../middleware/authMiddleware');

router.use(authenticateToken);
router.use(requireRole('ADMIN', 'HOD'));

router.get('/', userController.listUsers);
router.post('/', userController.createUser);
router.put('/:id', requireRole('ADMIN'), userController.updateUser);
router.delete('/:id', requireRole('ADMIN'), userController.deleteUser);

module.exports = router;
