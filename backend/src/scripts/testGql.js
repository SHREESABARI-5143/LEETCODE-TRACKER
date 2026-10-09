const axios = require('axios');

async function test() {
  const query = `
    query userContestRankingInfo($username: String!) {
      userContestRankingHistory(username: $username) {
        attended
        rating
        ranking
        problemsSolved
        totalProblems
        finishTimeInSeconds
        contest {
          title
          startTime
        }
      }
    }
  `;

  for (const username of ['balahariharan003', 'Kavinkumar18', 'SHANMUGAVEL_R']) {
    try {
      const res = await axios.post('https://leetcode.com/graphql', {
        query,
        variables: { username }
      }, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Referer': 'https://leetcode.com/' }
      });

      const history = res.data?.data?.userContestRankingHistory || [];
      const attended = history.filter(h => h.attended);
      console.log(`=== ${username} (Attended: ${attended.length}) ===`);
      console.log(JSON.stringify(attended.slice(-5), null, 2));
    } catch (e) {
      console.error(username, e.message);
    }
  }
}

test();
