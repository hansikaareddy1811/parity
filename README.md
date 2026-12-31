<p align="center">
  <img src="src/app/icon.svg" width="58" height="58" alt="">
</p>

<h1 align="center">Parity</h1>

<p align="center">
  <strong>Can the business make it through the next 13 weeks?</strong><br>
  Forecast cash, weigh project exits and test new loan terms before taking a plan to the board.
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> &nbsp;·&nbsp;
  <a href="#try-a-turnaround">Try a turnaround</a> &nbsp;·&nbsp;
  <a href="#use-your-own-data">Use your own data</a> &nbsp;·&nbsp;
  <a href="#under-the-hood">Under the hood</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/radar-dark.png">
  <img src="docs/images/radar-light.png" width="100%" alt="Parity’s Diagnostic Radar for Sample EV &amp; Solar Co. shows a cash shortfall in week 9, the six faders of the Precision Datum Rail and a list of actions.">
</picture>

## Quick start

You’ll need **Node.js 24** and **npm**. The demo runs without an account, database or AI key.

```sh
git clone https://github.com/hansikaareddy1811/parity.git
cd parity
npm ci
npm run dev
```

Open [localhost:3000](http://localhost:3000), choose a demo company and select **Launch Sandbox**. Use **?** beside the theme switch to open the guide.

## Try a turnaround

Start with **Sample EV & Solar Co. · FY25**. The company has ₹18.50 crore in cash. By week 9, it can’t cover its payments.

In **Radar**, the bronze line marks the healthy threshold for each pillar. Select the **Liquidity** fader or its card to see how current assets compare with bills due within a year. Press **Esc** to close the details.

1. Open **Survival** and find the week the cash curve crosses zero.
2. Select **Simulate Turnaround** in the sidebar. Compare the two curves.
3. Open **Capital** to see which projects the plan exits. In **Debt Lab**, switch **Apply freed cash** off and back on to see what those exits contribute.
4. In **Capital**, select **Add sample proposals** to see which new investments fit the budget, cash reserve and risk limit.
5. In **Debt Lab**, open a lender to test a moratorium, a prepayment or a balloon. The comparison shows the monthly relief beside the lifetime cost.
6. Select **View Board Dossier** to download the plan as a PDF or explore the figures in Excel.

| Sample EV · FY25 | Starting forecast | Simulated plan |
| :--- | ---: | ---: |
| First cash shortfall | Week 9 | None in 13 weeks |
| Cash at the end of week 13 | −₹13.80 Cr | ₹86.20 Cr |
| Monthly loan payments | ₹28.60 Cr | ₹12.72 Cr |
| Loan covenants breached | 3 | 0 |

The plan frees up **₹100 crore** in working capital. A separate **₹109.50 crore** from project exits goes toward paying down debt. The company can now cover 13 weeks of payments and meet its loan conditions, but its **D** grade still signals risk.

> All three demo companies are fictional. Try **Kova Consumer Goods** or **Verve Precision Mfg** next. Your browser remembers each company and financial year separately. **Reset** clears just the selected case.

## Use your own data

Once private workspaces are configured, sign up and open **Data Hub** to create a company. Import statements from PDF and loan or project ledgers from Excel or CSV. Review the figures, correct any errors and confirm them before they enter the financial profile. Loan covenants can come from the ledger template or be typed in Data Hub or Debt Lab.

<details>
<summary><strong>Set up private workspaces</strong></summary>

Copy [`.env.example`](.env.example) to `.env.local` and set `BETTER_AUTH_URL` to your app’s address. Run this command once and use its output for `BETTER_AUTH_SECRET`.

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

- **Local development** — Leave `DATABASE_URL` empty. Parity keeps company records and local sign-ins under `.data/`.
- **Neon PostgreSQL** — Set `DATABASE_URL` and run `npm run db:push` to create the tables. See the [deployment guide](docs/architecture.md#vercel-configuration) for hosted accounts.
- **Document extraction** — Open **AI Key (BYOK)** to test and save a personal key or configure a [server provider](docs/architecture.md#provider-configuration). PDF mapping sends selected text to that provider. Scanned pages are sent as images only after you choose to read them, and need a vision model such as Gemini or OpenAI. Clear your key on a shared device. Excel and CSV templates work without a model.

Restart the app after changing the settings. Keep `.env.local` and `.data/` private.

</details>

## Under the hood

Parity uses **Next.js** and **TypeScript**. The [financial engine](src/engine) uses decimal arithmetic for forecasts, project valuations and debt calculations. Co-Pilot cites the figures behind its answers. Press <kbd>⌘</kbd> + <kbd>K</kbd> or <kbd>Ctrl</kbd> + <kbd>K</kbd> to ask a question.

<details>
<summary><strong>Run the checks</strong></summary>

```sh
npm test              # Unit tests
npm run test:coverage # Financial engine coverage
npm run test:benchmark # Messy documents and turnaround plans, end to end
npm run typecheck     # TypeScript
npm run build         # Production build
```

For the browser walkthrough, install Chrome, run `npm run start` on port 3000 after building, then run `npm run test:sandbox` in a second terminal.

</details>

[Architecture](docs/architecture.md) · [Data model](docs/schema.md) · [Design system](docs/design-system.md) · [Regression report](docs/regression.md)
