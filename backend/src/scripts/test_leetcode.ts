const axios = require('axios');

async function testLeetcode() {
  const query = `
    query fullLeetcodeProfile($username: String!) {
      matchedUser(username: $username) {
        username
        submitStats {
          acSubmissionNum {
            difficulty
            count
            submissions
          }
        }
        userCalendar {
          streak
          totalActiveDays
          submissionCalendar
        }
      }
      recentAcSubmissionList(username: $username, limit: 100) {
        titleSlug
        timestamp
      }
    }
  `;

  try {
    const resp = await axios.post('https://leetcode.com/graphql', {
      query,
      variables: { username: 'dhiva1208' }
    }, {
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'
      }
    });

    const data = resp.data?.data;
    console.log('Username:', data?.matchedUser?.username);
    console.log('Submit stats:', data?.matchedUser?.submitStats);
    console.log('Recent AC count:', data?.recentAcSubmissionList?.length);
    console.log('User calendar sub cal length:', data?.matchedUser?.userCalendar?.submissionCalendar?.length);
    const cal = JSON.parse(data?.matchedUser?.userCalendar?.submissionCalendar || '{}');
    console.log('Submission Calendar parsed entries:');
    const sorted = Object.entries(cal).map(([ts, count]) => {
      const d = new Date(Number(ts) * 1000);
      return { timestamp: ts, date: d.toISOString(), count };
    }).sort((a, b) => b.timestamp - a.timestamp);
    console.dir(sorted.slice(0, 15), { depth: null });
  } catch (err) {
    console.error('Error fetching LeetCode:', err.message, err.response?.data);
  }
  process.exit(0);
}

testLeetcode();
