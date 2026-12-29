# Deployment

This covers one person or household running their own copy. To serve many people with separate accounts, see [HOSTED.md](HOSTED.md).

> CI builds the Docker setup on x64 and arm64 for every push, starts it and has it make speech. Nobody has used it day to day.

## Settings

| Variable | Purpose |
|---|---|
| `AUDRE_HOST` | Address to listen on. Default `127.0.0.1` |
| `AUDRE_PORT` | Default `4747` |
| `AUDRE_PASSWORD` | Required when not on loopback. 12 characters or more |
| `AUDRE_ALLOWED_HOSTS` | Host names allowed with a password, separated by commas |
| `AUDRE_DATA_DIR` | Where the library is kept |
| `AUDRE_MODEL_DIR` | Voice model folder, if separate |
| `AUDRE_WEB_DIR` | Built interface, if moved |
| `AUDRE_FFMPEG` | Path to FFmpeg, if not found |
| `AUDRE_SOURCE_URL` | Link to your source, required by the AGPL if you change Audre for others |

## Opening it to a network

1. Set `AUDRE_PASSWORD` and `AUDRE_ALLOWED_HOSTS`.
2. Put a proxy with TLS in front, such as Caddy: `books.example.com { reverse_proxy 127.0.0.1:4747 }`
3. Allow uploads of up to 250 MB in the proxy.

Apps can sign in with `Authorization: Bearer <password>`.

## Backup, upgrade and rollback

- Back up in Settings, or with `audre backup library.zip`. It leaves out audio and API keys.
- Upgrades change the database automatically. Older versions refuse a newer database, so **back up before upgrading**.
- To roll back, start the old version with an empty data folder and restore the backup.
