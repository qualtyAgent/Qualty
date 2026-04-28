# VPS Setup

## 1. Create a GitHub Personal Access Token

GitHub → Settings → Developer settings → Personal access tokens → Tokens (classic) → Generate new token:

- **Name:** `qualty-vps`
- **Scopes:** `repo` + `read:packages`

Copy the token — you'll need it for both steps below.

## 2. Docker access (GHCR)

```bash
echo "<TOKEN>" | docker login ghcr.io -u <GITHUB_USERNAME> --password-stdin
```

This saves credentials to `~/.docker/config.json`, which Watchtower uses to pull updated images.

## 3. Git access (clone/pull)

```bash
git config --global credential.helper store
git clone https://github.com/qualtyagent/larpscan.git
# enter GitHub username + token as password when prompted
```

Credentials are saved to `~/.git-credentials` so future `git pull` works without prompting.

## 4. SSH key setup

Copy your SSH key to the VPS so you can log in without a password:

```bash
ssh-copy-id -i ~/.ssh/id_vps_strdf qualty@***REMOVED***
```

Test it:

```bash
ssh -i ~/.ssh/id_vps_strdf qualty@***REMOVED***
```

## 5. Set up Doppler

Secrets are managed in Doppler. The VPS authenticates with a service token (non-interactive, doesn't count against the 3-user free-tier limit).

### Install the Doppler CLI

```bash
sudo apt-get install apt-transport-https ca-certificates curl gnupg -y
curl -sLf --retry 3 --tlsv1.2 --proto "=https" \
  'https://packages.doppler.com/public/cli/gpg.DE2A7741A397C129.key' | \
  sudo gpg --dearmor -o /usr/share/keyrings/doppler-archive-keyring.gpg
echo "deb [signed-by=/usr/share/keyrings/doppler-archive-keyring.gpg] https://packages.doppler.com/public/cli/deb/debian any-version main" | \
  sudo tee /etc/apt/sources.list.d/doppler-cli.list
sudo apt-get update && sudo apt-get install -y doppler
```

### Create and configure a service token

1. In the Doppler dashboard, go to project `qualty` -> config `prd` -> Access -> Generate Service Token. Name it `vps-production`.
2. On the VPS, scope the token to the project directory:

```bash
doppler configure set token dp.st.prd.XXXX --scope ~/larpscan
```

### Generate `.env` from Doppler

```bash
cd ~/larpscan
./scripts/sync-env.sh
```

This script downloads all `prd` secrets and writes them to `.env` atomically. Re-run it whenever a secret changes in Doppler.

## 6. Run with Docker Compose

From the project root on the VPS:

```bash
docker compose -f docker-compose.prod.yml up --build -d
```

## 7. Verify deployment

Read backend logs:

```bash
docker compose -f docker-compose.prod.yml logs -f backend
```

Healthcheck:

```bash
curl -i https://qualty.io/api/v1/health
```