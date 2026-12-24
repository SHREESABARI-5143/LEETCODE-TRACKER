const express = require('express');
const router = express.Router();

router.get('/', (req, res) => {
  res.json({
    institutionName: 'CodeTrack',
    institutionCode: '',
    departmentCode: '',
    academicYear: process.env.ACADEMIC_YEAR || '2025–26'
  });
});

module.exports = router;
