const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const uploadController = require('../controllers/uploadController');
const { authenticateToken, requireRole } = require('../middleware/authMiddleware');
const scopeMiddleware = require('../middleware/scopeMiddleware');

const uploadsDir = path.join(__dirname, '../uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const dir=path.join(uploadsDir,String(req.college.id));
    fs.mkdirSync(dir,{recursive:true,mode:0o700});
    cb(null,dir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
    cb(null, 'roster-' + uniqueSuffix + path.extname(file.originalname));
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 15 * 1024 * 1024 }, // 15MB
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ext === '.xlsx' || ext === '.xls') {
      cb(null, true);
    } else {
      cb(new Error('Only Excel files (.xlsx, .xls) are allowed!'));
    }
  }
});

router.use(authenticateToken, requireRole('ADMIN', 'HOD'));
router.use(scopeMiddleware);

router.post('/', upload.single('file'), (req,res,next)=>require('../platform/context').run(req.college.id,()=>uploadController.uploadStudents(req,res,next)));
router.post('/commit', uploadController.commitUpload);
router.get('/history', uploadController.getUploadHistory);
router.get('/template', uploadController.downloadTemplate);

module.exports = router;
