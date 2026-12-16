# Nexus Repository Manager Setup

This guide sets up Sonatype Nexus Repository 3 for the BuyMesh project and
connects Maven, Docker and Jenkins to it.

All hosts, ports and credentials are configured through environment variables.
Never hardcode a server address or password in this repository.

| Variable | Meaning | Local example |
|---|---|---|
| `NEXUS_URL` | Base URL used by Maven and Jenkins | `http://localhost:8091` |
| `NEXUS_USER` | Deploy user | `jenkins-deployer` |
| `NEXUS_PASSWORD` | Deploy user password | from Jenkins credentials / `.env` |
| `REGISTRY` | Docker registry address used by Jenkins | `localhost:5000` |

`NEXUS_URL` from the host is usually the published Nexus port. Inside Docker
Compose, Jenkins and Nexus share a network and can use the service name
(`http://nexus:8081`).

---

## 1. Add the Nexus service

The service already lives in `management/docker-compose.mgmt.yml`:

```yaml
services:
  nexus:
    image: sonatype/nexus3:<pin-a-version>
    container_name: nexus
    restart: unless-stopped
    ports:
      - "127.0.0.1:8091:8081"
      - "127.0.0.1:5000:5000"
    environment:
      - INSTALL4J_ADD_VM_PARAMS=-Xms1g -Xmx2g -XX:MaxDirectMemorySize=2g
    volumes:
      - nexus-data:/nexus-data

volumes:
  nexus-data:
```

- **Non-root:** the official Nexus image runs as the `nexus` user (UID 200) by
  default. Verify it with `docker exec nexus id -u` and only add `user:` if the
  image default changes. With a named volume no host permission work is needed.
  With a bind mount instead run `sudo chown -R 200:200 ./nexus-data`.
- **Java:** the image bundles its own JRE; the project Java version only applies
  to Maven builds.
- **Memory:** scale the heap values to the host. Nexus starts slowly.

## 2. Start Nexus and wait

```bash
docker compose -f management/docker-compose.mgmt.yml --project-name buymesh-mgmt up -d nexus
docker logs -f nexus     # wait for "Started Sonatype Nexus"
```

Check it is up, using the configured URL:

```bash
curl -fsS "$NEXUS_URL/service/rest/v1/status" >/dev/null && echo "Nexus OK"
```

Restart persistence: `docker compose ... restart nexus` and re-check the status
and repository contents afterwards.

## 3. Initial admin setup

```bash
docker exec nexus cat /nexus-data/admin.password
```

Open `$NEXUS_URL` in a browser, sign in as `admin`, set a new password and
finish the wizard. Disable anonymous access.

## 4. Jenkins to Nexus networking

Containers in the same Compose network reach Nexus as `http://nexus:8081`.
The Jenkins pipeline uses the `NEXUS_URL` environment variable, so set it to the
address Jenkins can actually reach:

- same Compose network: `http://nexus:8081`
- remote Nexus: `https://<your-nexus-host>` (set it in Jenkins, not in Git)

## 5. Create repositories

In the Nexus UI: **Settings → Repositories → Create repository**.

| Purpose | Recipe | Name | Policy |
|---|---|---|---|
| Hosted releases | `maven2 (hosted)` | `buymesh-release` | Version policy **Release**, Deployment policy **Disable redeploy** |
| Hosted snapshots | `maven2 (hosted)` | `buymesh-snapshots` | Version policy **Snapshot**, Deployment policy **Allow redeploy** |
| Maven Central proxy | `maven2 (proxy)` | `maven-central-proxy` | Remote `https://repo1.maven.org/maven2/`, Release |
| Group | `maven2 (group)` | `buymesh-group` | Members: `buymesh-release`, `buymesh-snapshots`, `maven-central-proxy` |
| Docker hosted | `docker (hosted)` | `buymesh-docker` | HTTP connector port `5000` |

Group member order matters: put hosted releases and snapshots before the proxy.

### Screenshots

Repository overview:

![Nexus repository list](nexus-repository-list.png)

Hosted release repository:

![buymesh-release](nexus-browser-buymesh-release.png)

Hosted snapshot repository:

![buymesh-snapshots](nexus-browser-buymesh-snapshots.png)

Docker hosted repository:

![buymesh-docker](nexus-browser-buymesh-docker.png)

## 6. Least-privilege deploy user

Create a role and a local user instead of using `admin`:

- **Settings → Security → Roles → Create role**
  - ID: `buymesh-deployer`
  - Privileges (no delete):
    - `nx-repository-view-maven2-buymesh-release-read`
    - `nx-repository-view-maven2-buymesh-release-add`
    - `nx-repository-view-maven2-buymesh-release-edit`
    - `nx-repository-view-maven2-buymesh-snapshots-read`
    - `nx-repository-view-maven2-buymesh-snapshots-add`
    - `nx-repository-view-maven2-buymesh-snapshots-edit`
    - `nx-repository-view-maven2-buymesh-group-read`
    - `nx-repository-view-docker-buymesh-docker-read`
    - `nx-repository-view-docker-buymesh-docker-add`
    - `nx-repository-view-docker-buymesh-docker-edit`
- **Settings → Security → Users → Create local user**
  - ID: `jenkins-deployer`
  - Strong password
  - Role: `buymesh-deployer`

Do not grant `nx-repository-view-...-delete` to CI credentials. Release
redeploy is already disabled by the repository policy; the delete privilege is
a separate permission and must be kept for administrators only.

Verify access (reads come from the environment, not from committed files):

```bash
curl -I -u "$NEXUS_USER:$NEXUS_PASSWORD" "$NEXUS_URL/repository/buymesh-group/"   # 200
curl -I "$NEXUS_URL/repository/buymesh-group/"                                   # 401
```

## 7. Configure Maven

All six backend services use one shared settings file and a small
`.mvn/maven.config` in each service:

```
backend/
├── .mvn/settings.xml
├── api-gateway/.mvn/maven.config
├── discovery-server/.mvn/maven.config
├── media-service/.mvn/maven.config
├── order-service/.mvn/maven.config
├── product-service/.mvn/maven.config
└── user-service/.mvn/maven.config
```

`backend/.mvn/settings.xml`:

```xml
<settings>
    <servers>
        <server>
            <id>nexus-releases</id>
            <username>${env.NEXUS_USER}</username>
            <password>${env.NEXUS_PASSWORD}</password>
        </server>
        <server>
            <id>nexus-snapshots</id>
            <username>${env.NEXUS_USER}</username>
            <password>${env.NEXUS_PASSWORD}</password>
        </server>
        <server>
            <id>nexus-group</id>
            <username>${env.NEXUS_USER}</username>
            <password>${env.NEXUS_PASSWORD}</password>
        </server>
    </servers>

    <mirrors>
        <mirror>
            <id>nexus-group</id>
            <mirrorOf>*</mirrorOf>
            <url>${env.NEXUS_URL}/repository/buymesh-group/</url>
        </mirror>
    </mirrors>
</settings>
```

Each service's `.mvn/maven.config`:

```
-s
../.mvn/settings.xml
```

Export the variables before running Maven locally:

```bash
export NEXUS_URL='<your-nexus-url>'
export NEXUS_USER='jenkins-deployer'
export NEXUS_PASSWORD='<password>'
```

In Jenkins, use the credentials store (`nexus-creds`) and the pipeline
environment, never plain text. Both pipelines define:

```groovy
environment {
    NEXUS_CREDS    = credentials('nexus-creds')
    NEXUS_USER     = "${NEXUS_CREDS_USR}"
    NEXUS_PASSWORD = "${NEXUS_CREDS_PSW}"
    NEXUS_URL      = 'http://nexus:8081'
}
```

`NEXUS_URL` above is the in-network Compose address; change it in Jenkins if
your Nexus lives elsewhere. Do not put a personal server URL in the repository.

Add this block at the root of each service `pom.xml`, as a direct child of
`<project>`:

```xml
<distributionManagement>
    <repository>
        <id>nexus-releases</id>
        <url>${env.NEXUS_URL}/repository/buymesh-release/</url>
    </repository>
    <snapshotRepository>
        <id>nexus-snapshots</id>
        <url>${env.NEXUS_URL}/repository/buymesh-snapshots/</url>
    </snapshotRepository>
</distributionManagement>
```

Notes:

- The six service POMs already contain this block and are versioned
  `0.0.1-SNAPSHOT` by default, so normal main builds publish to
  `buymesh-snapshots`.
- `backend/e2e-tests` is a test module only and has no
  `distributionManagement`.
- Service Dockerfiles currently run plain `mvn clean package`; they do not load
  the shared settings. If image builds must also resolve through Nexus, copy
  `.mvn/settings.xml` into the build stage and pass `-s`.

### Publish a snapshot

```bash
cd backend/user-service
./mvnw deploy -DskipTests
```

Browse `buymesh-snapshots` → `com/buy01/user/0.0.1-SNAPSHOT/`: you should see
the timestamped `.pom` and `.jar`. Snapshot redeploy is allowed.

### Publish a release manually

```bash
cd backend/user-service
./mvnw versions:set -DnewVersion=1.0.0 -DgenerateBackupPoms=false
./mvnw deploy -DskipTests
```

It lands in `buymesh-release` under `com/buy01/user/1.0.0/`.

Deploying the same release version again must fail with HTTP 409
("cannot be updated as asset already exists and redeploy is not allowed").
Releases are immutable; choose a new version instead.

Make a visible change before releasing a new version so the JARs really differ.

## 8. Publish a release from Jenkins

A normal push to `main` publishes snapshots only. Releases are cut with the
separate job defined in `management/Jenkinsfile.release`.

Add it in Jenkins:

1. **New Item → Pipeline**
2. Definition: **Pipeline script from SCM**
3. SCM: the repository URL
4. Branch: `main`
5. Script Path: `management/Jenkinsfile.release`

Parameters: `SERVICE` (one service or `all`), `RELEASE_VERSION` (e.g. `1.0.0`),
optional `NEXT_DEV_VERSION`, `DRY_RUN`. Nexus access comes from the
`nexus-creds` credential and `NEXUS_URL` environment as in the main Jenkinsfile.

Run it only after the main pipeline is green on `main`. It sets the version,
runs `mvn deploy`, verifies the POM is downloadable from `buymesh-release`, and
optionally archives a patch with the next `-SNAPSHOT` version (it does not
commit). See [JENKINS_PIPELINE_SETUP.md](JENKINS_PIPELINE_SETUP.md#release-job).

## 9. Docker repository

- Repository recipe: `docker (hosted)`
- Name: `buymesh-docker`
- HTTP connector: port `5000`
- **Settings → Security → Realms**: enable **Docker Bearer Token Realm**
- Grant the deploy role the Docker read/add/edit privileges listed above

Log in and push images. Use the registry address Jenkins can reach:

```bash
docker login "$REGISTRY" -u "$NEXUS_USER"
docker tag user-service-image:0.0.1-SNAPSHOT "$REGISTRY/buymesh/user-service:0.0.1-SNAPSHOT"
docker push "$REGISTRY/buymesh/user-service:0.0.1-SNAPSHOT"
docker pull "$REGISTRY/buymesh/user-service:0.0.1-SNAPSHOT"
```

If Nexus is behind an HTTPS reverse proxy the registry endpoint can differ from
`NEXUS_URL`; configure the reachable registry address in the Jenkins
`REGISTRY` value instead of committing it to the repository.

---

# Troubleshooting

| # | Symptom | Cause | Fix |
|---|---|---|---|
| 1 | `401` on group `curl` | Anonymous access is disabled | Expected. Use `-u "$NEXUS_USER:$NEXUS_PASSWORD"` |
| 2 | `Malformed POM: Unrecognised tag: 'repository'` | Repositories inside `<dependencyManagement>` | Move to `<distributionManagement>` under `<project>` |
| 3 | `authentication failed ... status: 401` on deploy | Maven not sending credentials | Check `backend/.mvn/settings.xml` and exported env vars |
| 4 | `Could not find artifact ... in nexus-group` | Group not reaching proxy, or cached "not found" | Add proxy to group, invalidate caches, rebuild with `-U` |
| 5 | Spring Boot plugin artifacts not resolved | Same cached failure as #4 | Same fix as #4 |
| 6 | `409 ... redeploy is not allowed` on deploy | Version already released | Releases are immutable; bump the version |

## 1. `401` when testing the group anonymously

```bash
curl -I "$NEXUS_URL/repository/buymesh-group/"
# HTTP/1.1 401 Unauthorized
```

Expected. Test with credentials:

```bash
curl -I -u "$NEXUS_USER:$NEXUS_PASSWORD" "$NEXUS_URL/repository/buymesh-group/"
# HTTP/1.1 200 OK
```

## 2. Malformed POM

```xml
<distributionManagement>
    <repository>
        <id>nexus-releases</id>
        <url>${env.NEXUS_URL}/repository/buymesh-release/</url>
    </repository>
    <snapshotRepository>
        <id>nexus-snapshots</id>
        <url>${env.NEXUS_URL}/repository/buymesh-snapshots/</url>
    </snapshotRepository>
</distributionManagement>
```

## 3. `authentication failed ... 401` on `mvn deploy`

1. Test credentials outside Maven:
   ```bash
   curl -I -u "$NEXUS_USER:$NEXUS_PASSWORD" "$NEXUS_URL/repository/buymesh-group/"
   ```
   `401`: wrong password or inactive user. `200`: credentials are fine, so Maven
   is not loading them.
2. Check what Maven loads:
   ```bash
   cd backend/user-service
   ./mvnw help:effective-settings | head -60
   ```
   The `nexus-group` mirror and `nexus-*` servers must be present.

## 4. `Could not find artifact ... in nexus-group`

Compare the proxy and the group:

```bash
curl -I -u "$NEXUS_USER:$NEXUS_PASSWORD" \
  "$NEXUS_URL/repository/maven-central-proxy/commons-jxpath/commons-jxpath/1.3/commons-jxpath-1.3.jar"
curl -I -u "$NEXUS_USER:$NEXUS_PASSWORD" \
  "$NEXUS_URL/repository/buymesh-group/commons-jxpath/commons-jxpath/1.3/commons-jxpath-1.3.jar"
```

Proxy `200` and group `404` means the group is not reaching the proxy.

1. **Settings → Repositories → `buymesh-group`**: ensure `maven-central-proxy`
   is in the Members list and save.
2. Invalidate the cache on `maven-central-proxy` and `buymesh-group`.
3. Clear Maven's cached failures and rebuild with `-U`:

```bash
find ~/.m2/repository -name "*.lastUpdated" -delete
find ~/.m2/repository -name "resolver-status.properties" -delete
./mvnw clean deploy -DskipTests -U
```

Also check that the proxy remote URL is exactly `https://repo1.maven.org/maven2/`
and the repository is Online.

## Useful checks

```bash
docker logs --tail 50 nexus
cd backend/user-service && ./mvnw help:effective-settings | head -60
mvn -v
./mvnw clean deploy -DskipTests -U
```

## Notes

- **Java version:** the backend services use Spring Boot 2.7.18 and Java 11.
  `backend/e2e-tests` targets Java 21. The Nexus container uses its own bundled
  JRE.
- **Ports:** Nexus maps host port `8091` to container port `8081`; Docker uses
  host port `5000`. Keep these configurable through env; do not expose them
  publicly without TLS and access control.
- **Security:** restrict Nexus to a private network or put it behind an HTTPS
  reverse proxy. Never commit `.env` files or passwords.
