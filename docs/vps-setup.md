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

## 5. Copy environment variables

Copy the `.env` file from your local machine to the VPS project root:

```bash
scp -i ~/.ssh/id_vps_strdf ./.env qualty@***REMOVED***:~/larpscan/.env
```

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
curl -i https://api.qualty.io/api/v1/health
```