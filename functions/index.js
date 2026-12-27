// OPTIONAL but required for real money: Razorpay webhook -> activate premium.
// Deploying Cloud Functions needs the Firebase Blaze plan.
// Setup:
//   firebase functions:secrets:set RAZORPAY_WEBHOOK_SECRET
//   firebase deploy --only functions
// Then add the printed URL as a Razorpay webhook for event "payment.captured".
const { onRequest } = require('firebase-functions/v2/https');
const { defineSecret } = require('firebase-functions/params');
const admin = require('firebase-admin');
const crypto = require('crypto');

admin.initializeApp();
const webhookSecret = defineSecret('RAZORPAY_WEBHOOK_SECRET');

exports.razorpayWebhook = onRequest({ secrets: [webhookSecret] }, async (req, res) => {
  const signature = req.headers['x-razorpay-signature'] || '';
  const expected = crypto.createHmac('sha256', webhookSecret.value())
    .update(req.rawBody).digest('hex');
  if (signature !== expected) return res.status(400).send('Bad signature');

  const payment = req.body?.payload?.payment?.entity;
  if (req.body?.event !== 'payment.captured' || !payment) return res.status(200).send('Ignored');

  const { uid, plan, paymentDoc } = payment.notes || {};
  const PLAN_MS = { trial: 12 * 3600e3, plus15: 15 * 864e5, plus30: 30 * 864e5, gold: 365 * 864e5 };
  if (!uid || !PLAN_MS[plan]) return res.status(200).send('No notes');

  const db = admin.firestore();
  await db.doc(`users/${uid}`).update({
    plan,
    planExpiresAt: Date.now() + PLAN_MS[plan],
  });
  if (paymentDoc) {
    await db.doc(`payments/${paymentDoc}`).update({
      status: 'paid', razorpayPaymentId: payment.id, paidAt: admin.firestore.FieldValue.serverTimestamp(),
    }).catch(() => {});
  }
  return res.status(200).send('OK');
});
