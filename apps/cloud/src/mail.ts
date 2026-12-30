// SPDX-License-Identifier: AGPL-3.0-only
/** The few messages the service sends. Plain text, and never anything a stranger typed. */
import { createTransport } from 'nodemailer'

export interface Mail { to: string; subject: string; text: string }
export type Send = (mail: Mail) => Promise<void>
/** `url` is any SMTP service, such as smtps://user:password@mail.example.com:465. */
export function smtp(url: string, from: string): Send {
  if (!/^smtps?:\/\//.test(url)) throw new Error('AUDRE_SMTP_URL must start with smtp:// or smtps://.')
  const secure = url.startsWith('smtps:'), local = /@?(localhost|127\.0\.0\.1)[:/]/.test(url), transport = createTransport({ url, connectionTimeout: 15_000, socketTimeout: 30_000, ...(secure || local ? {} : { requireTLS: true }) })
  // Click tracking would rewrite the secret links in these messages and send them past another company.
  return async m => { await transport.sendMail({ ...m, from, headers: { 'X-SMTPAPI': JSON.stringify({ filters: { clicktrack: { settings: { enable: 0 } }, opentrack: { settings: { enable: 0 } } } }) } }) }
}

const end = '\n\nIf you did not ask for this, you can ignore it. Nothing changes.\n\nAudre'
export const messages = {
  signUp: (link: string) => ({ subject: 'Create your Audre account', text: `Open this link to choose a password and finish your account. It works once, for 24 hours.\n\n${link}${end}` }),
  invited: (link: string) => ({ subject: 'Your invitation to Audre', text: `You are invited to use Audre, which reads books and articles aloud. Open this link to choose a password. It works once, for 14 days.\n\n${link}${end}` }),
  haveOne: (origin: string) => ({ subject: 'You already have an Audre account', text: `Someone, probably you, tried to create an account with this address. You already have one.\n\nSign in, or choose "Forgot your password?" there:\n${origin}${end}` }),
  reset: (link: string) => ({ subject: 'Choose a new Audre password', text: `Open this link to choose a new password. It works once, for one hour.\n\n${link}${end}` }),
  newAddress: (link: string) => ({ subject: 'Confirm your new address for Audre', text: `Open this link to use this address for your Audre account. It works once, for 24 hours.\n\n${link}${end}` }),
  addressChanged: () => ({ subject: 'Your Audre email address was changed', text: 'Your Audre account now uses a different email address. Use the new one to sign in.\n\nIf you did not do this, contact us right away.\n\nAudre' }),
  // `device` is one of our own names for browsers, not what the browser said.
  newBrowser: (device: string, when: string, origin: string) => ({ subject: 'New sign-in to your Audre account', text: `Someone, probably you, signed in to your Audre account from a browser it had not been opened in before.\n\n${device}\n${when}\n\nIf this was you, there is nothing to do. You also get this message after clearing your cookies, or in a private window.\n\nIf it was not you, choose "Forgot your password?" on the sign-in page. That signs everyone out:\n${origin}\n\nAudre` }),
  passwordChanged: (origin: string) => ({ subject: 'Your Audre password was changed', text: `Someone, probably you, changed the password of your Audre account. Everyone was signed out, and access keys stopped working.\n\nIf this was not you, choose "Forgot your password?" on the sign-in page and contact us right away:\n${origin}\n\nAudre` }),
  keyCreated: (origin: string) => ({ subject: 'An access key was created for your Audre account', text: `Someone, probably you, created an access key. Whoever has it can open your library without your password, for a year.\n\nTo end it, open Settings and choose "Sign out" beside it:\n${origin}/#/settings\n\nIf this was not you, change your password too.\n\nAudre` }),
  passkeyAdded: (origin: string) => ({ subject: 'A passkey was added to your Audre account', text: `Someone, probably you, added a passkey to your Audre account. It can be used to sign in without your password.\n\nIf this was not you, choose "Forgot your password?" on the sign-in page. That removes every passkey and signs everyone out:\n${origin}\n\nAudre` }),
  assistant: (host: string, origin: string) => ({ subject: 'An assistant can now read your Audre library', text: `Someone, probably you, let ${host} read your books and notes as an assistant. It cannot change anything.\n\nTo end this, open Settings and choose "Sign out" beside it:\n${origin}/#/settings\n\nIf this was not you, change your password too.\n\nAudre` }),
  blocked: (origin: string, terms?: string) => ({ subject: 'A book in your Audre library was blocked', text: `We received a complaint that a book in your library infringes someone's rights, and have blocked it. You cannot open it for now. Nothing else in your library has changed.\n\nTo see which book it is, open Settings and look for "Blocked books":\n${origin}/#/settings\n\nIf you think this is a mistake, or you have the right to use the book, contact us.${terms ? ` Our terms say how:\n${terms}` : ''}\n\nAudre` }),
  unblocked: (origin: string) => ({ subject: 'A book in your Audre library is available again', text: `A book that was blocked in your library can be opened again, with your place and notes:\n${origin}\n\nAudre` }),
  twoStep: (on: boolean, origin: string) => ({ subject: `Two-step sign-in was turned ${on ? 'on' : 'off'} for your Audre account`, text: `Someone, probably you, turned two-step sign-in ${on ? 'on' : 'off'} for your Audre account.\n\nIf this was not you, choose "Forgot your password?" on the sign-in page${on ? ' and contact us right away' : ', then turn it on again'}:\n${origin}\n\nAudre` }),
  started: (plan: string, price: string, origin: string, seller?: string | null) => ({ subject: `Your ${plan} plan has started`, text: `Thank you. Your ${plan} plan is active.\n\nIt costs ${price} a month, plus any tax, and renews every month until you cancel. To change or cancel it, or to see invoices, open Settings and choose "Manage plan":\n${origin}/#/settings\n\n${seller ? `Payments are handled by Stripe. Its pages and receipts may show the name ${seller}, which belongs to the same company.\n\n` : ''}Audre` }),
  alert: (text: string, origin: string) => ({ subject: 'Audre server: something needs a look', text: `${text}\n\n${origin}\n\nSent by the server itself to its admins.` }),
  failed: (origin: string) => ({ subject: 'Your Audre payment did not go through', text: `We could not take this month's payment. We will try again. Your plan stays active for 7 days from the first failed payment.\n\nTo use another card, open Settings and choose "Manage plan":\n${origin}/#/settings\n\nAudre` }),
  canceled: (until: string | null, origin: string) => ({ subject: 'Your Audre plan will not renew', text: `Your plan is canceled${until ? ` and stays active until ${until}` : ''}. You will not be charged again.\n\nYour library stays available to open and download for at least 60 days after that:\n${origin}/#/settings\n\nAudre` }),
  ended: (origin: string) => ({ subject: 'Your Audre plan has ended', text: `Your plan has ended, and you will not be charged again. New speech and uploads have stopped.\n\nYou can still open and download your library for at least 60 days:\n${origin}/#/settings\n\nThe free Audre app can open the library you download.\n\nAudre` }),
}
