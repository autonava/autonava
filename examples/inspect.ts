import { AutoNavaBrowser } from '../src/index.js';

const target = process.argv[2] ?? 'https://example.com';
const browser = await AutoNavaBrowser.launch({ headless: false });
try {
  await browser.open(target);
  const elements = await browser.find({ type: 'css', value: 'a,button,input,select,textarea' });
  console.log(JSON.stringify(elements, null, 2));
} finally {
  await browser.close();
}
