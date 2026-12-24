const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');

const authRouter = require('./routes/auth');
const studentsRouter = require('./routes/students');
const usersRouter = require('./routes/users');
const departmentsRouter = require('./routes/departments');
const uploadRouter = require('./routes/upload');
const questionListsRouter = require('./routes/questionLists');
const reportsRouter = require('./routes/reports');
const leaderboardRouter = require('./routes/leaderboard');
const analyticsRouter = require('./routes/analytics');
const profileRouter = require('./routes/profile');
const configRouter = require('./routes/config');

const app = express();
if(process.env.RENDER==='true') app.set('trust proxy',1);
app.use((req,res,next)=>{if(req.path.startsWith('/api/'))res.set('Cache-Control','no-store');next()});

app.use(helmet({contentSecurityPolicy: {directives: {
  fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com'],
  imgSrc: ["'self'", 'data:', 'blob:', 'https:']
}}}));
if (process.env.CORS_ORIGIN) app.use(cors({ origin: process.env.CORS_ORIGIN }));
app.post('/api/platform/webhook',express.raw({type:'application/json',limit:'256kb'}),require('./platform/billing').webhook);
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));
app.use('/api/platform',require('./platform/routes'));
if (process.env.NODE_ENV !== 'production') app.use(morgan('dev'));

// Mount routes under both /api and /api/v1 prefixes for complete compatibility
['/api', '/api/v1'].forEach((prefix) => {
  app.use(`${prefix}/auth`, authRouter);
  app.use(`${prefix}/students`, studentsRouter);
  app.use(`${prefix}/users`, usersRouter);
  app.use(`${prefix}/proctors`, usersRouter);
  app.use(`${prefix}/departments`, departmentsRouter);
  app.use(`${prefix}/upload`, uploadRouter);
  app.use(`${prefix}/question-lists`, questionListsRouter);
  app.use(`${prefix}/reports`, reportsRouter);
  app.use(`${prefix}/leaderboard`, leaderboardRouter);
  app.use(`${prefix}/analytics`, analyticsRouter);
  app.use(`${prefix}/profile`, profileRouter);
  app.use(`${prefix}/config`, configRouter);
});

app.get('/healthz', async (req, res) => {
  try {
    await require('./config/db').query('SELECT 1');
    res.json({ok:true});
  } catch { res.sendStatus(503); }
});
app.use('/api', (req,res) => res.sendStatus(404));
const web = require('path').resolve(__dirname, '../../frontend/dist');
app.use(express.static(web));
app.get('*', (req,res) => res.sendFile(web + '/index.html'));
app.use((err, req, res, next) => {
  res.status(err.status || 500).json({ error: 'Request failed' });
});
module.exports = app;
