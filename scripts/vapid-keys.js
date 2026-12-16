// Prints a new VAPID key pair for exam reminders (#40, D25). Usage: npm run vapid-keys
// Paste both into Vercel (Production and Preview) as VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY.
// Never commit them. A new pair makes every phone's existing subscription stop working:
// students then turn reminders off and on again.

import webpush from 'web-push';

const { publicKey, privateKey } = webpush.generateVAPIDKeys();
console.log(`VAPID_PUBLIC_KEY=${publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${privateKey}`);
