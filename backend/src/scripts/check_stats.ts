const analyticsService = require('../services/analyticsService');

async function check() {
  const scope = {
    buildStudentWhere: (alias, extraConds = [], extraParams = []) => {
      let where = 'WHERE 1=1';
      for (const c of extraConds) where += ' AND ' + c;
      return { whereSql: where, params: extraParams };
    }
  };

  const res7d = await analyticsService.getDailyTopPerformers(scope, '7d');
  console.log('Top performers for 7d:');
  for (const y of res7d) {
    console.log(y.label, y.performers.map(p => ({ name: p.name, solvedInPeriod: p.solvedInPeriod, total: p.totalSolved })));
  }

  const res30d = await analyticsService.getDailyTopPerformers(scope, '30d');
  console.log('Top performers for 30d:');
  for (const y of res30d) {
    console.log(y.label, y.performers.map(p => ({ name: p.name, solvedInPeriod: p.solvedInPeriod, total: p.totalSolved })));
  }

  process.exit(0);
}

check().catch(e => { console.error(e); process.exit(1); });
