# Skill Passport: talent management and quiz portal

A multi-organization (multi-tenant) portal where learners complete training quizzes, trainers follow up, and admins track progress and shortlist people for roles. It runs entirely on Google: **Google Apps Script** is the server, and a **private Google Sheet in the owner's Google Drive** is the database. There is no other hosting and no monthly bill beyond the Google account.

**What is in this folder**

| Folder | What it holds |
|---|---|
| `apps-script/` | The 5 files you paste into Google Apps Script: `Code.gs`, `Crypto.gs`, `Themes.gs`, `Index.html`, `appsscript.json` |
| `samples/` | Excel files: quiz template, people template, 4 sample quizzes, a sample people list |
| `preview/index.html` | Open in a browser to try the whole app with sample data. It runs the real server code on a stand-in for Google, so nothing is saved. |
| `source/` | Source code, build tool and automated tests (for developers) |

> **Status, 28 Dec 2026.** The app passes 39 automated tests against an in-memory stand-in for Google's services, and every screen was checked in a browser at phone and desktop sizes. It has **not yet run on a live Google account**. The first live run (steps below) is the real test.

---

## 1. Put the TEST portal live (about 20 minutes, on a computer)

Use a Google account that exists only for this portal, not a personal Gmail. A paid **Google Workspace** account is strongly recommended (see "Limits" below).

1. Sign in to that Google account and open **[script.new](https://script.new)**. Name the project `Skill Passport TEST`.
2. Click the gear icon (**Project Settings**) and tick **Show "appsscript.json" manifest file in editor**.
3. Back in the **Editor**, create these files and paste the contents from `apps-script/`, using exactly these names:
   - `Code.gs` (replace what is already there)
   - `Crypto.gs` (**+ > Script**, name it `Crypto`)
   - `Themes.gs` (**+ > Script**, name it `Themes`)
   - `Index.html` (**+ > HTML**, name it `Index`)
   - `appsscript.json` (already in the list; replace its content)
4. Click **Save**. In the function menu at the top choose **setup**, then click **Run**. Approve the permissions Google asks for (it will warn that the app is unverified, because it is your own: choose **Advanced**, then **Go to Skill Passport TEST**).
5. Open **Execution log** at the bottom. Copy the **super admin email and starting password** shown there. It is shown only once.
6. Choose **addSampleData** and click **Run**. The log lists every sample account and one shared sample password. Copy it.
7. Click **Deploy > New deployment**. Choose type **Web app**. Set **Execute as: Me** and **Who has access: Anyone**. Click **Deploy** and copy the **Web app URL**. This is the test portal's address. It has three sign-in pages (see "Sign-in pages" below).
8. Open **Project Settings > Script properties**. Copy the value of **MASTER_KEY** into a password manager. **If this key is lost, the data cannot be read by anyone.**

What `setup` created: a Google Sheet called *Skill Passport data (TEST)*, a Drive folder *Skill Passport backups (TEST)*, and three daily jobs (reminders at 9 am, reports and backup at 9 pm, deadline backup just after midnight, India time).

### Check the first live run

Please try these and tell us anything that looks different:

- Open the super admin sign-in page (the web app address with `?page=super` at the end) and sign in. You will be asked to choose your own password.
- Sign in as a sample admin, learner and trainer (the sample password from step 6). Take a quiz, then reload the page.
- Upload `samples/quiz - Basic Numeracy.xlsx` as an admin, and `samples/people - sample upload.xlsx`.
- Download the Excel template from the Quizzes page (this checks that downloads work inside Google's page frame).
- How long does sign-in take? (Each password check is deliberately slow to protect against guessing.)
- Next morning: open **Executions** in the Apps Script editor and check that `morning`, `nightly` and `afterDeadline` ran.

## 2. Move to PRODUCTION after testing is approved

Keep the test portal as it is for future testing, and create a separate production portal:

1. Repeat section 1 in a **new** Apps Script project named `Skill Passport` (steps 1 to 5, 7 and 8). **Skip step 6**: no sample data in production.
2. In the new project, choose **markAsProduction** and click **Run**. The yellow TEST banner disappears and emails no longer start with `[TEST]`.
3. Save the production **MASTER_KEY** separately from the test key.
4. Sign in as super admin, create the real organizations and their admins.

If instead you want the test portal itself to become production: run **removeSampleData**, then **markAsProduction**. `markAsProduction` refuses to run while any sample data is left.

## 3. Updating the app later

Replace the changed files in the editor, run **setup** once more (it only adds anything new, such as a new tab, and never touches existing data), then **Deploy > Manage deployments > pencil icon > Version: New version > Deploy**. The URL stays the same. Never edit the Sheet structure by hand or change the MASTER_KEY.

---

## 4. How it works

### Who can do what

| | Super admin | Admin | Trainer | Learner |
|---|---|---|---|---|
| Create organizations, add admins, pause an organization | ✓ | | | |
| See dashboards across all organizations, backups, activity log | ✓ | | | |
| Open any organization and do everything an admin can there | ✓ | | | |
| Upload quizzes from Excel, publish, unpublish, archive | ✓ | own org | | |
| Add people one by one or upload a list from Excel | ✓ | own org | | |
| Create batches (groups) with trainers and learners | ✓ | own org | | |
| Assign quizzes to a batch, picked people or a pasted list, with a target date | ✓ | own org | | |
| Talent management: shortlist people by completed trainings | ✓ | own org | | |
| Reset a password (to a new starting password), pause, export or delete a person | ✓ | own org | | |
| Dashboard of their own learners, follow-up dates and notes | ✓ | ✓ | own learners | |
| End-of-day report (in the app and by email each evening) | ✓ | ✓ | own learners | |
| Take assigned quizzes, see their passport and progress | | | ✓ | ✓ |
| Ask to change own profile (approved by an admin; an admin's own changes by the super admin) | | ✓ | ✓ | ✓ |
| Approve or turn down profile changes | ✓ | own org's learners and trainers | | |

Nobody, including the super admin, can see anyone's password.

### Sign-in pages

Each kind of account has its own sign-in page. Add the ending shown to the web app address:

| Who | Page | Address |
|---|---|---|
| Learners and trainers | Main sign-in | the web app address as it is (ends in `/exec`) |
| Admins | Admin sign-in | `…/exec?page=admin` |
| Super admin | Super admin sign-in | `…/exec?page=super` |

Everyone signs in with their **email or mobile number** and password. An account can sign in only on its own page: an admin on the main page is told to use the admin page, and the same for the others. This message appears only after the right password, so it tells a stranger nothing. The main page links to the admin page; the super admin page is not linked from anywhere, so share it only with the portal owner. The two staff pages have a dark cover so nobody mixes them up with the learners' page.

If the super admin is locked out, the owner of the Google account runs **resetSuperAdmin** in the Apps Script editor. It shows a new starting password once in the log.

### Profile fields

First name, last name, phone, email, education (School, Graduate, Post Graduate), work skills, trainings completed (quizzes passed plus trainings done elsewhere), trainings assigned, completion status, state, district, board and role. Sign-in is by **email or mobile number** plus password, on the sign-in page for that kind of account.

### Profile changes and training history

Learners, trainers and admins can change any of their own profile fields under **Profile**, including name, mobile and email. The change is sent for approval and nothing changes until it is approved:

- An admin approves or turns down changes from learners and trainers in their organization (**People > Profile changes to approve**, also flagged on the dashboard). A reason is required to turn one down, and the person sees it.
- An admin's own changes are approved by the super admin (shown on the Overview, then **Open > People**). Nobody can approve their own change.
- A new request replaces one that is still waiting, and the person can cancel it.
- Approving a new email or mobile changes how that person signs in. The same email or mobile can't belong to two people.

**Training history stays with the person, not the name.** Every completed training is linked to the person's account, so it stays on their record when their name changes. Each training shows the name it was earned under ("Earned as"), and earlier names are kept with the date they stopped being used. Learners see this under **My training history**; admins see it when they open a person. Every request, approved or not, stays on record (included when an admin downloads a person's data).

### Quiz file format (Excel)

One row per question, with these column headings (see `samples/quiz-template.xlsx`):

| Question | Option A | Option B | Option C | Option D | Correct Option |
|---|---|---|---|---|---|

The correct option can be written as `A`–`D`, `1`–`4`, or the option's own text. A CSV file saved from Excel also works. The file is read in the browser and checked before anything is uploaded.

### People file format (Excel)

`First Name, Last Name, Phone, Email, Access (User or Trainer), Education, Work Skills, Trainings Completed, State, District, Board, Role, Batch`. Each person needs a first name and an email or phone. Everyone in one upload gets the same starting password (shown once to the admin); each person must choose their own at first sign-in. Starting passwords stop working after 7 days. If the `Batch` column is filled, people are put in that batch, which is created if needed.

### Reminders, reports and backups

- **Reminders:** every morning, each learner with an unfinished training gets an email if 3 or more days passed since it was assigned or since the last reminder. The nearest deadlines go first. Reminders also show on the learner's home page.
- **End-of-day report:** every evening, trainers get a summary of their own learners (completed today, follow-ups due, due in 3 days, overdue), and admins get the same for their organization. The same report is in the app under **Day report**.
- **Backups:** every evening, and just after midnight following any quiz deadline, a copy of the data Sheet is saved to the backup folder in Drive. The newest 60 copies are kept. Copies stay encrypted. To restore, put a backup copy's ID into the `SHEET_ID` script property (with the same MASTER_KEY).
- Sample accounts use `.example` addresses and never receive email. In the test portal every email subject starts with `[TEST]`.

### Sample data

`addSampleData` creates two organizations, 18 accounts (1 extra super admin, 3 admins, 3 trainers, 11 learners), 4 quizzes and a mix of results: some people doing well, some behind, some overdue. Kavya Iyer must choose a new password at first sign-in, to show that step. `removeSampleData` removes all of it, leaving no trace.

### Look and feel

The concept is a **skill passport**: every training a learner passes is stamped into their passport. Three colour themes (Passport, Chalkboard, Monsoon) are included. A random one is picked on each visit; anyone can try them and keep one under **Profile**. There is also a Calm mode with less movement. To add a theme, edit only `Themes.gs`.

---

## 5. Security and privacy

- **Encrypted in the Sheet:** names (including earlier names), phone numbers, emails, education, skills, state, district, board, role, profile change requests, follow-up notes, organization names and shortlists. They use XChaCha20-Poly1305 (via the audited `@noble` libraries), with a separate key per purpose derived from MASTER_KEY. Each value is tied to its row, so a value copied into another row does not decrypt.
- **Readable in the Sheet** (needed for counting and filtering without decrypting everything): record IDs, organization IDs, access level, status, dates, scores, quiz titles and questions.
- **Passwords** are stored only as slow, salted, peppered scrypt hashes. Sign-in tokens are stored only as hashes. Emails and phones are found by keyed hash, never stored in plain text.
- **Organizations are walled off on the server:** every request is checked for sign-in, access level and organization. Admins cannot see or change another organization's data, even by guessing IDs (covered by automated tests).
- 5 wrong passwords lock that account for 15 minutes. Changing a password, a reset, or pausing an account signs the person out everywhere.
- Text that looks like a spreadsheet formula is always stored as plain text.
- The activity log keeps 180 days of sign-ins and changes.
- **Who can read the data:** anyone who can edit the Apps Script project can read MASTER_KEY, and so can decrypt the Sheet. Give editor access to nobody else. Losing MASTER_KEY loses the data.
- Deleting a person removes their account, results and their ID from the activity log. Admins can download everything held about a person.

## 6. Known limits

- **Tested on a stand-in for Google until the first live run.** Emails, triggers, Drive backups and the speed of sign-in on Google's servers have not been seen live yet.
- **People online at once:** Google runs at most 30 requests at the same time for the account that owns the app. A quiz loads once and is submitted once, and a busy submit retries automatically (answers are kept on the device), but hundreds of people signing in in the same minute will wait. Spread large groups over the day.
- **Email quota:** a free Gmail account can send to 100 recipients a day, a Workspace account 1,500 (Google's published limits, checked 27 Dec 2026). Reminders stop before the quota runs out so the evening reports can still go; learners still see reminders in the app.
- **Where data is stored:** Google decides where Drive data is stored. Setting the account up in India does not by itself keep the data in India; Google's "Data regions" setting offers only the US or Europe, on Enterprise plans.
- No email verification and no self-service "forgot password": an admin sets a new starting password.
- Dashboards show data as of when the page was opened; press a tab again to refresh. If two admins edit the same thing at once, the last save wins.
- Quiz time limits are kept by the browser, not enforced by the server.
- Size: designed for a few thousand people and tens of thousands of quiz results. Much more than that would need a different database.

## 7. For developers

```
cd source
npm install
npm test          # builds apps-script/ and preview/, then runs the tests
node tools/samples.js   # rewrites the Excel files in samples/
```

Edit files in `source/src/`, never the built files. `shared.js` holds rules used by both the server and the page (status, reminder timing). Only `doGet`, `api` and the owner functions may have names without a trailing underscore; a test enforces this, because any such function can be called by a visitor.
