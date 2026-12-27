# Twiggy Genie — Authentication & User Profile

## Added features
- Create an account using name, email, and password.
- Log in and log out.
- Passwords are stored as salted scrypt hashes; plain-text passwords are not saved.
- Save diet preference (Any, Vegetarian, Non-Vegetarian, Jain, Eggetarian).
- Save multiple allergens to avoid.
- The saved profile is loaded after logging in and remains available after a server restart.

## Storage and notes
- Account records and saved food profiles are stored in `data/users.json`.
- Do not delete `data/users.json` after users have registered; it contains account records.
- Login sessions are held in server memory. Users may need to log in again after restarting the server.
- This is a local/demo authentication implementation. For a public production deployment, add HTTPS, rate limiting, secure cookie-based sessions, account recovery, and a persistent session store.
- The existing dish and restaurant datasets and other project files are retained.

## Run
From the project folder:
```bash
npm install
npm start
```
Open `http://localhost:3000`.
