import dotenv from 'dotenv';
dotenv.config();

import app from './app';
import { logger } from './config/logger';

const PORT = process.env.PORT || 4000;

const server = app.listen(PORT, () => {
  logger.info(`CodeTrack analytics backend running on Port ${PORT}`);
  logger.info(`API Documentation available at http://localhost:${PORT}/docs`);

  // Initialize background cron jobs
  try {
    const { initCronScheduler } = require('./jobs/cronSync');
    initCronScheduler();
    logger.info('Periodic sync cron scheduler initialized.');
  } catch (err) {
    logger.warn({ err }, 'Failed to initialize sync cron scheduler');
  }

  try {
    const { initContestCron } = require('./jobs/contestCron');
    initContestCron();
    logger.info('Automated contest discovery cron initialized.');
  } catch (err) {
    logger.warn({ err }, 'Failed to initialize contest cron');
  }
});

process.on('SIGTERM', () => {
  logger.info('SIGTERM received. Shutting down server gracefully.');
  server.close(() => {
    logger.info('Process terminated.');
  });
});
