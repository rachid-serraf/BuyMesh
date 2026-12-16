# Jenkins Pipeline Setup

The main pipeline is defined in [`Jenkinsfile`](../Jenkinsfile) at the repository
root. It is a multi-service pipeline: the `servicesList()` function is the single
place to register a service, and change detection decides which services are
tested, scanned, built, and deployed.

A separate release job in [`management/Jenkinsfile.release`](../management/Jenkinsfile.release)
handles version bumps and publishing to `buymesh-release`.

## Pipeline Behavior

### Pull requests

1. Checkout source code
2. Detect changed files and changed services
3. Run unit tests for the changed services
4. Publish JUnit results
5. Run SonarQube analysis and wait for the quality gate
6. Stop without building images or publishing

### Pushes to `main`

1. Checkout source code
2. Detect changed files and changed services
3. Run unit tests for the changed services
4. Publish JUnit results
5. Run SonarQube analysis and wait for the quality gate
6. Build Docker images for the changed services
7. Smoke-test the built JVM images
8. Publish JARs to `buymesh-snapshots` (Maven `deploy`)
9. Push Docker images to Nexus
10. Run E2E tests when services or E2E tests changed
11. Deploy the changed services
12. Run health checks
13. Clean up old local images

Infrastructure changes to `docker-compose.yml` or `Jenkinsfile` mark all services
as changed.

### Release job (manual)

Normal `main` builds only publish snapshot versions (e.g. `0.0.1-SNAPSHOT`) to
`buymesh-snapshots`. To publish an immutable release, run the separate job
defined in `management/Jenkinsfile.release` **after** the main pipeline is green
on `main`.

The release job:

1. Validates `RELEASE_VERSION` (must be `X.Y.Z` and must not contain `-SNAPSHOT`)
2. Checks that the version does not already exist in `buymesh-release`
3. Sets the selected service POM(s) to the release version
4. Runs `mvn deploy` to `buymesh-release`
5. Verifies the POM is downloadable from Nexus
6. Optionally sets a next `-SNAPSHOT` version and archives a patch (not committed)

Create it in Jenkins as **New Item → Pipeline → Pipeline script from SCM**,
with Script Path `management/Jenkinsfile.release` and branch `main`.

Release job parameters:

| Parameter | Default | Purpose |
|---|---|---|
| `SERVICE` | `user-service` | Service to release, or `all` |
| `RELEASE_VERSION` | (required) | Release version, e.g. `1.0.0` |
| `NEXT_DEV_VERSION` | empty | Optional next dev version, e.g. `1.0.1-SNAPSHOT` |
| `DRY_RUN` | `false` | Validate only without publishing |

Do not run it on every push. Releases are immutable: deploying the same version
again fails with HTTP 409. Run the main pipeline with a new snapshot version,
then release once per milestone.

To trigger the release job automatically after a green `main` build, add a
post-build action **Trigger parameterized build on other projects** in the main
job with a `RELEASE_VERSION` parameter, or trigger it manually.

## Build Parameters (`Jenkinsfile`)

| Parameter | Default | Purpose |
|---|---|---|
| `RUN_E2E` | `false` | Run E2E tests on main-branch builds |
| `DEPLOY_ENABLED` | `true` | Deploy changed services on main-branch builds |

Email notifications are sent to `NOTIFY_EMAIL` from the Jenkins configuration
(for example via an environment variable or the `emailext` settings), not from a
pipeline parameter.

## Jenkins Requirements

### Job type

Use a **Multibranch Pipeline** or **GitHub Branch Source** job for the main
pipeline. It uses Jenkins branch metadata such as `BRANCH_NAME`, `CHANGE_ID`, and
`CHANGE_TARGET`.

The pipeline builds from the repository configured in Jenkins and uses the
`Jenkinsfile` in the repository root. Do not hardcode a repository URL in
documentation or scripts; configure it in the Jenkins job.

### Plugins

- Pipeline
- Git
- GitHub Branch Source (for automatic webhook triggers)
- JUnit
- Workspace Cleanup
- Timestamper
- SonarQube Scanner
- Email Extension

### Agent requirements

The Jenkins agent must have:

- Git
- Docker CLI and Docker Compose v2 (`docker compose`)
- Java 11 for the Maven services (global tool `jdk11`)
- Java 21 for `backend/e2e-tests` (the module uses Spring Boot 4.x)
- Node.js 20 and npm for the frontend
- Chromium for Angular headless tests
- Permission to access the Docker socket

The provided management image installs Docker CLI, Docker Compose, Node.js, and
Chromium. Service POMs use Spring Boot 2.7.18 and Java 11.

### Jenkins configuration

The following are configured in Jenkins, not in this repository:

- Credential `nexus-creds` (username/password) with Nexus deploy rights. It must
  **not** have delete/admin privileges.
- Credential `APP_ENV_FILE` (file) containing the runtime `.env` used by Docker
  Compose.
- SonarQube server named `SonarQube-Server`
- Global tool named `sonar-scanner`
- SMTP settings for `emailext`
- Nexus address and credential, defined in the pipeline `environment` block the
  same way as the main Jenkinsfile:

  ```groovy
  environment {
      NEXUS_CREDS    = credentials('nexus-creds')
      NEXUS_USER     = "${NEXUS_CREDS_USR}"
      NEXUS_PASSWORD = "${NEXUS_CREDS_PSW}"
      NEXUS_URL      = 'http://nexus:8081'
  }
  ```

  `http://nexus:8081` is the in-network Compose address; change it in Jenkins if
  Nexus lives elsewhere. Do not commit a personal server URL.
- `REGISTRY`, the reachable Nexus Docker registry address for the agent (for
  local Compose this is the host/port published by the Nexus container).

`APP_ENV_FILE` must contain the runtime `.env` used by Docker Compose, including
`SPRING_PROFILES_ACTIVE`, JWT keys, database credentials, Kafka settings, and the
internal API key. Do not commit that file.

## Running Jenkins Locally

```bash
cp management/.env.example management/.env
# Set SONAR_DB_PASSWORD, NEXUS_URL, NEXUS_USER and NEXUS_PASSWORD in management/.env
docker compose -f management/docker-compose.mgmt.yml --project-name buymesh-mgmt up -d --build
```

Jenkins is bound to `127.0.0.1:8084` and SonarQube to `127.0.0.1:9000` by
default (both localhost only). Use an SSH tunnel or an authenticated reverse
proxy if remote access is required.

If the `jenkins-data` volume was previously created while Jenkins ran as root,
fix its ownership once:

```bash
docker run --rm -v buymesh-mgmt_jenkins-data:/var/jenkins_home \
  eclipse-temurin:21-jre-alpine chown -R 1000:1000 /var/jenkins_home
```

## GitHub Webhook

To trigger Jenkins automatically:

1. Open the repository settings in GitHub.
2. Go to **Webhooks** and add a webhook.
3. Use `<jenkins-url>/github-webhook/` as the payload URL, where
   `<jenkins-url>` is the address configured for your Jenkins instance.
4. Enable **push** and **pull request** events.
5. Ensure GitHub can reach Jenkins through any reverse proxy or firewall.

## Test Reports

The pipeline publishes:

- Backend Maven Surefire reports from `backend/*/target/surefire-reports/*.xml`
- Frontend Karma JUnit reports from `frontend/test-results/*.xml`
- E2E Surefire reports from `backend/e2e-tests/target/surefire-reports/*.xml`

E2E Compose logs are archived as `e2e-compose.log`. Jenkins keeps the last 10
builds.

## Deployment and Rollback

Deployment uses the `APP_ENV_FILE` credential, snapshots the current image for
each service in `.prev_<service>`, and recreates only the changed services with
Docker Compose.

If deployment or the health check fails, the pipeline restores the previous
image for each service and recreates the containers. Rollback is image-level
only; database migrations and external state are not rolled back automatically.

Old local images are pruned by the pipeline (last 3 numeric tags are kept) so
rollback still has images available. Old snapshot artifacts are retained in
Nexus; configure a Nexus cleanup policy for `buymesh-snapshots` if you want
automatic expiry.

## Notifications

The pipeline sends an email on success and failure to `NOTIFY_EMAIL`. Failure
notifications include the requestor, developers, and culprits. The email is sent
inside `catchError` so a notification problem does not change the build result.

## Security Notes

- Jenkins runs as the unprivileged `jenkins` user, not root.
- The Jenkins container is not privileged; it uses the mounted Docker socket.
- Jenkins and SonarQube bind to localhost by default.
- Runtime secrets are provided through the `APP_ENV_FILE` Jenkins credential.
- The Nexus deploy user must use least privilege: read/add/edit on the allowed
  repositories, no delete.
- `.env` files are ignored by Git and must not be committed. The example files
  contain placeholders only.
- Configure Jenkins authorization and role-based access control for shared
  environments; those settings are not stored in this repository.

## Troubleshooting

### Pipeline waits for an agent

The main pipeline uses `agent any`. If jobs are assigned to a specific agent,
set the label in the Jenkins job configuration or disable the agent restriction.

### `Could not find credentials entry with ID ...`

Create the `nexus-creds` or `APP_ENV_FILE` credential in Jenkins, or update the
credential ID in the pipeline.

### SonarQube quality gate never returns

Check the SonarQube server configuration named `SonarQube-Server`, the
`sonar-scanner` global tool, and that Jenkins can reach SonarQube.

### Docker permission denied

Verify the Jenkins user can access the mounted Docker socket. The management
entrypoint adds the Jenkins user to the socket's group on startup; restart the
Jenkins container after changing the host Docker group.

### Docker push fails

Check that the `REGISTRY` value is reachable from the Jenkins container and that
the Nexus Docker repository is configured with the Docker Bearer Token realm and
the deploy role has Docker privileges. Direct host port 5000 is not exposed
everywhere; if Nexus is behind a reverse proxy use the proxy registry endpoint.

### E2E tests are skipped

E2E tests run only on `main` when `RUN_E2E` is true and either a service changed
or a file under `backend/e2e-tests/` changed.
