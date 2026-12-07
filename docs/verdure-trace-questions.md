# Question for Verdure: how should Trace access get switched on?

Everything else on the parametric flow is built and tested. The only part still
simulated is the final step — switching on the customer's Verdure Trace access
after they pay. These are the questions needed to make it real.

---

## The short version (for WhatsApp or a call)

> When someone pays for a parametric product on the website, how should Verdure
> Trace find out, so their access gets switched on? Is there a way for our system
> to do it automatically, or does someone on the Trace side set them up by hand?

---

## The fuller version (for email)

**Subject:** Quick question on Verdure Trace — last piece of the parametric flow

Hi [name],

When a customer buys a parametric product on the VPI website and pays, their
Verdure Trace access needs to be switched on. That step is currently simulated,
so I need to know how it should actually work.

Three questions:

**1. How should we tell Verdure Trace that someone has paid?**

- a) Trace gives us a way to switch it on automatically, so it happens within
  seconds of payment *(their technical person and I would sort out the details)*
- b) We send through a regular list of paid customers, and someone on the Trace
  side sets them up
- c) Something else — how is it handled today?

**2. Where does the customer actually log in afterwards?**

- a) They log in to Verdure Trace directly, and we only create their access
- b) They log in on the VPI website, and we pass them through to Trace

**3. What does Trace need in order to identify a customer?**

Email address? Phone number? A farmer or customer ID? Anything else?

**And one practical thing:** who on the Verdure Trace side should I speak to,
and is there a test environment I can try against before we go live?

Nothing else is waiting on this — payments, subscriptions and the dashboard are
done and tested. This is only the last step that switches a paying customer's
access on.

Thanks,
Desmond

---

## Why each question matters (for your own reference — no need to send)

| Question | What it decides |
|---|---|
| 1 | Whether activation is automatic or a manual queue someone works through. If it's manual, the dashboard already shows a "paid but not activated" list to work from. |
| 2 | Whether VPI ever needs customer logins at all. The database is ready for them, but nothing is built, and it should stay that way unless the answer is (b). |
| 3 | Whether we are capturing the right details at checkout. If Trace needs something we do not currently ask for, the checkout form needs it added. |
| Contact + test environment | Whether this can be built and proven before go-live, or only tested in production. |

Answer (1) alone is enough to start. (2) and (3) can follow.
