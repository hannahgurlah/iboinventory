const { Client } = require('pg');

const regions = [
  'ap-southeast-1', 'ap-southeast-2', 'ap-northeast-1', 'ap-south-1',
  'us-east-1', 'us-east-2', 'us-west-1', 'us-west-2',
  'eu-central-1', 'eu-west-1', 'eu-west-2', 'sa-east-1', 'ca-central-1'
];

async function checkRegion(region) {
  const url = `postgresql://postgres.hwkusxshaacjuyepyzhu:%5Bsh0r3L!n32026GRElij%40h143%5D@aws-0-${region}.pooler.supabase.com:6543/postgres`;
  const c = new Client({ connectionString: url, connectionTimeoutMillis: 5000 });
  try {
    await c.connect();
    await c.query('SELECT 1');
    console.log('SUCCESS: ' + region);
    console.log('URL: ' + url);
    await c.end();
    process.exit(0);
  } catch (err) {
    if (err.message.includes('Tenant or user not found')) {
      // wrong region
    } else {
      console.log('Error in ' + region + ':', err.message);
    }
  }
}

Promise.all(regions.map(r => checkRegion(r))).then(() => {
  console.log('Failed to find matching region.');
  process.exit(1);
});
