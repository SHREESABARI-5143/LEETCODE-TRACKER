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

app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(morgan('dev'));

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

// Health check endpoint
app.get('/', (req, res) => {
  res.json({ status: 'CodeTrack analytics server online', version: '1.0.0' });
});

// Global error handler
app.use((err, req, res, next) => {
  console.error('[Unhandled Server Error]:', err);
  res.status(err.status || 500).json({ error: err.message || 'Internal Server Error' });
});

module.exports = app;
