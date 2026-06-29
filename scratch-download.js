const https = require('https');
const fs = require('fs');

const url = 'https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js';
const dest = 'public/html5-qrcode.min.js';

https.get(url, (res) => {
  if (res.statusCode === 200) {
    const file = fs.createWriteStream(dest);
    res.pipe(file);
    file.on('finish', () => {
      file.close();
      console.log('Download completed successfully.');
    });
  } else {
    console.error('Failed to download, status code:', res.statusCode);
  }
}).on('error', (err) => {
  console.error('Error downloading:', err.message);
});
