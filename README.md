<div align="center">

<img src="src/app/icon.svg" width="64" height="64" alt="">

# Parity

### Can this business pay its bills for the next 13 weeks?

Parity helps a company in financial trouble see when its cash runs out,<br>
test ways to fix it, and take a clear plan to the board.

[**Try the demo**](#try-the-demo) &nbsp;·&nbsp; [**See a rescue**](#watch-a-rescue) &nbsp;·&nbsp; [**Use your own numbers**](#use-your-own-numbers) &nbsp;·&nbsp; [**For developers**](#for-developers)

</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/radar-dark.png">
  <img src="docs/images/radar-light.png" width="100%" alt="The Radar page for a sample company. Six sliders show its financial health, and three of them sit far below the healthy line.">
</picture>

## What it does

Add a company’s financial statements, and Parity walks through six steps.

| | Step | The question it answers |
| :---: | :--- | :--- |
| **00** | **Data** | Are these numbers right? You check every figure before it is used. |
| **01** | **Radar** | How healthy is the company, and what is going wrong? |
| **02** | **Survival** | Which week does the cash run out, and what would delay it? |
| **03** | **Capital** | Which projects are worth keeping, selling or starting? |
| **04** | **Debt Lab** | What if the lenders agreed to easier terms? |
| **05** | **Dossier** | How do we show the board? Download it as a PDF or Excel file. |

All the steps share **one pot of cash**. If a plan spends the same money twice, Parity warns you and shows how much is missing.

You can also ask **Co-Pilot** questions such as *“Why is my debt increasing?”* It answers from the company’s own figures and shows where each one came from.

## Try the demo

You need [Node.js 24](https://nodejs.org). The demo needs no account, database or AI key.

```sh
git clone https://github.com/hansikaareddy1811/parity.git
cd parity
npm ci
npm run dev
```

Open [localhost:3000](http://localhost:3000), pick a company and select **Launch Sandbox**. Nothing you change can break it, and **Reset** takes you back to the start.

## Watch a rescue

Meet **Sample EV & Solar Co.**, a made-up company with ₹18.50 crore in the bank. By week 9 it can no longer pay its bills.

Select **Simulate Turnaround** in the sidebar, and Parity tries three fixes together:

1. **Collect sooner.** Customers pay 25 days earlier, which brings in ₹100 crore.
2. **Sell what isn’t working.** Two weak projects are sold for ₹109.50 crore, and the money pays down loans.
3. **Ease the loans.** Lenders cut interest by 6 percentage points and allow five more years to repay.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/cash-dark.png">
  <img src="docs/images/cash-light.png" width="100%" alt="Cash over 13 weeks. The dashed line falls below zero in week 9. The solid line, with customers paying sooner, stays well above zero.">
</picture>

<p align="center"><sub>The dashed line is today’s path. The solid line shows the first fix on its own.</sub></p>

With all three fixes in place:

| | Today | After the plan |
| :--- | ---: | ---: |
| Cash runs out | Week 9 | Not within 13 weeks |
| Cash left after 13 weeks | −₹13.80 crore | **₹133.84 crore** |
| Loan payments each month | ₹28.60 crore | **₹12.72 crore** |
| Broken loan conditions | 3 | **0** |
| Health grade | F | **D** |

The company survives, but a **D** is still a warning. The plan also depends on lenders agreeing to generous terms. Change any of it and watch the result move.

<table>
  <tr>
    <td width="50%" valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/images/debt-dark.png">
        <img src="docs/images/debt-light.png" alt="Debt Lab with sliders for the interest cut and extra repayment time, and the new monthly payment above them.">
      </picture>
      <p><strong>Debt Lab</strong><br>Move a slider to see the new monthly payment.</p>
    </td>
    <td width="50%" valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/images/report-dark.png">
        <img src="docs/images/report-light.png" alt="The board report opening on its executive summary, with buttons to download a PDF or an Excel file.">
      </picture>
      <p><strong>Dossier</strong><br>The whole plan, ready for the board.</p>
    </td>
  </tr>
</table>

<sub>₹1 crore is ₹10 million. All three demo companies are fictional.</sub>

## Use your own numbers

1. **Set up private accounts** using the steps below, then sign up and create your company in **Data**.
2. **Add your files.** Use PDFs for financial statements, and Excel or CSV for loans and projects. You can also type figures in.
3. **Check and confirm.** Nothing counts until you approve it. If something is missing, Parity says what it needs and still shows what it can.

<details>
<summary><strong>Set up private accounts</strong></summary>

<br>

Copy [`.env.example`](.env.example) to a new file named `.env.local`, and set `BETTER_AUTH_URL` to your app’s address, such as `http://localhost:3000`. Then run this once and paste the result in as `BETTER_AUTH_SECRET`:

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

**Where your data is kept**

- **On your computer:** leave `DATABASE_URL` empty. Everything is saved in a folder called `.data`.
- **Online:** set `DATABASE_URL` to a [Neon](https://neon.tech) database and run `npm run db:push` once to create its tables. The [hosting guide](docs/architecture.md#vercel-configuration) covers the rest.

Restart the app after changing these settings. Keep `.env.local` and `.data` private.

</details>

<details>
<summary><strong>Read PDFs with AI</strong></summary>

<br>

Reading figures from a PDF needs a key from an AI provider. Add yours in the app, or [set one up for everyone](docs/architecture.md#provider-configuration). Excel and CSV files work without one.

- **What is sent:** text from your PDF goes to the provider you choose. Scanned pages are sent as pictures, and only after you agree.
- **Where your key is kept:** in your browser, never in the database. Clear it if you share the device.
- **What AI doesn’t do:** the maths. Ordinary code does every calculation, so the same numbers always give the same answer.

</details>

## For developers

Built with Next.js, TypeScript and PostgreSQL. The calculations live in [`src/engine`](src/engine), and tests cover every line of them.

<details>
<summary><strong>Run the checks</strong></summary>

<br>

| Command | What it checks |
| :--- | :--- |
| `npm test` | Individual parts of the app |
| `npm run test:coverage` | That tests cover all the calculations |
| `npm run test:regression` | That old bugs stay fixed |
| `npm run test:benchmark` | Messy real-world documents, from upload to report |
| `npm run typecheck` | Types |
| `npm run build` | The production build |

To test in a real browser, install Chrome and run `npm run build`, then `npm run start`. In a second terminal, run `npm run test:sandbox`.

</details>

**Read more:** [How it works](docs/architecture.md) · [Data model](docs/schema.md) · [Design](docs/design-system.md) · [Test report](docs/regression.md) · [Progress](progress.md)
