const axios = require('axios');

async function main() {
  const LEETCODE_GQL_URL = 'https://leetcode.com/graphql';
  const HEADERS = {
    'Content-Type': 'application/json',
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Referer': 'https://leetcode.com/'
  };

  // Approach: Use the ranking API to get question slugs from contest
  // This endpoint was referenced in the codebase
  try {
    const url = 'https://leetcode.com/contest/api/ranking/weekly-contest-521/?pagination=1&region=global';
    const res = await axios.get(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Referer': 'https://leetcode.com/contest/weekly-contest-521/',
        'Accept': 'application/json'
      },
      timeout: 15000
    });
    console.log('Ranking API keys:', Object.keys(res.data));
    if (res.data.questions) {
      console.log('Questions from ranking API:', JSON.stringify(res.data.questions, null, 2));
    }
    // Show first few ranking entries
    if (res.data.total_rank) {
      console.log('Total rank entries:', res.data.total_rank.length);
    }
  } catch (e) {
    console.error('Ranking API failed:', e.response?.status, e.message);
  }

  // Also try fetching a specific contest question to check if we can verify
  try {
    const query = `
      query getQuestionDetail {
        question(titleSlug: "two-sum") {
          questionId
          questionFrontendId
          title
          titleSlug
          difficulty
        }
      }
    `;
    const res = await axios.post(LEETCODE_GQL_URL, { query }, { headers: HEADERS, timeout: 10000 });
    console.log('\nQuestion verify test (two-sum):', JSON.stringify(res.data?.data?.question, null, 2));
  } catch (e) {
    console.error('Question verify failed:', e.response?.status, e.message);
  }
}

main().catch(console.error);
