import { AutoNavaBrowser } from '../src/index.js';

const browser = await AutoNavaBrowser.launch({ headless: false });
try {
  await browser.open('https://example.com');
  console.log('Current URL:', await browser.url());
  console.log('Page heading:', await browser.getText({ type: 'css', value: 'h1' }));
  console.log('Heading details:', await browser.find({ type: 'xpath', value: '//h1' }));
  await browser.screenshot('autonava-example.png');
} finally {
  await browser.close();
}
