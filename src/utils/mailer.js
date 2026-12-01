const nodemailer = require('nodemailer');
const { env } = require('../config/env');

let transporter = null;

function isSmtpConfigured() {
  return Boolean(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS);
}

function getTransporter() {
  if (!isSmtpConfigured()) return null;
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      auth: {
        user: env.SMTP_USER,
        pass: env.SMTP_PASS,
      },
    });
  }
  return transporter;
}

async function sendMailSafe({ to, subject, html, text }) {
  const tx = getTransporter();
  if (!tx || !to) return { sent: false, reason: 'smtp_not_configured' };
  try {
    await tx.sendMail({
      from: env.SMTP_FROM,
      to,
      subject,
      text,
      html,
    });
    return { sent: true };
  } catch (err) {
    console.error('[SMTP] Failed to send email:', err.message);
    return { sent: false, reason: err.message };
  }
}

module.exports = { isSmtpConfigured, sendMailSafe };
