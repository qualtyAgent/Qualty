# SSH Setup (VPS Access)

This lets you use `ssh my-vps` to connect to the production VPS and enables the tunnel scripts (`npm run tunnel`).

## 1. Generate an SSH key

Skip if you already have a key you want to use.

```bash
ssh-keygen -t ed25519 -f ~/.ssh/id_vps_qualty -C "your@email.com"
```

Press Enter twice to skip the passphrase (or set one if you prefer).

## 2. Get your public key added to the VPS

Send your public key to an existing team member:

```bash
cat ~/.ssh/id_vps_qualty.pub
```

They'll add it on the VPS:

```bash
# Run on the VPS (existing team member):
echo "ssh-ed25519 AAAA... your@email.com" >> /home/qualty/.ssh/authorized_keys
```

## 3. Configure the `my-vps` SSH alias

Add this block to `~/.ssh/config` (create the file if it doesn't exist):

```
Host my-vps
    HostName ***REMOVED***
    User qualty
    IdentityFile ~/.ssh/id_vps_qualty
    IdentitiesOnly yes
```

Replace `~/.ssh/id_vps_qualty` with your actual key path if different.

## 4. Test the connection

```bash
ssh my-vps
```

You should land in the home directory on the VPS. Type `exit` to disconnect.

## 5. Observability tunnels

With `my-vps` configured, the project's tunnel scripts forward VPS-only UIs to your local machine:

```bash
npm run tunnel           # All three: Langfuse + Grafana + Prometheus
npm run tunnel:langfuse  # Langfuse only (localhost:9092)
npm run tunnel:grafana   # Grafana + Prometheus (localhost:9091 + 9090)
```

Open in your browser while the tunnel is running:

| Service | URL | Credentials |
|---|---|---|
| Langfuse (LLM traces) | http://localhost:9092 | Your Langfuse account |
| Grafana (metrics) | http://localhost:9091 | `admin` / `GRAFANA_ADMIN_PASSWORD` from Doppler `prd` config |
| Prometheus (raw metrics) | http://localhost:9090 | No auth |

Hit **Ctrl+C** to close the tunnels.

## Troubleshooting

**`Permission denied (publickey)`** — your key isn't on the VPS yet. Ask a team member to add it (step 2).

**`port 9092 already in use`** — another tunnel or process is using that port. Kill it with `lsof -ti:9092 | xargs kill` and retry.

**`ssh: Could not resolve hostname my-vps`** — the `~/.ssh/config` block is missing or malformed. Check step 3.
