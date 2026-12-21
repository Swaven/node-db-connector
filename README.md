# node-db-connector
Unified db connection mgmt: provides a simple way to connect to MongoDB, Mysql and Redis databases.

It uses the following drivers:  
Mongo: [Mongoose](http://mongoosejs.com/) (provided by your app) or the [native driver](https://www.mongodb.com/docs/drivers/node/current/) (`mongodb@7.10.0`, bundled)  
Mysql: [promise-mysql](https://github.com/lukeb-uk/node-promise-mysql) (bundled)  
Redis: [redis](https://github.com/redis/node-redis) (**not bundled**: install `redis` v4+ in your app)  
**PostgreSQL support was removed in version 3.0.0 as we do not use it anymore.**

This package only handles connection & disconnect. Please refer to each driver's own documentation for how to query the DBs.

## Installation

```sh
npm install node-db-connector
npm install redis      # only if you use a Redis connection
npm install mongoose   # only if you use Mongoose (>=9.12.0, see below)
```

Requires **Node.js `>=20.19.0`**.


## Usage

````javascript
    var db = require('node-db-connector')

    try{      
      await db.init(configs, {})
      console.log('DBs connections OK')

      await db.close()
      console.log('All DBs closed')

    }
    catch(err){
      console.error('Something horrible happened: ' + err)
      await db.close() // releases the connections that did open
    }
````

## Breaking changes

⚠️ **node-db-connector@v8** upgrades the native `mongodb` driver to v7 (`7.10.0`) to resolve critical security vulnerability [GHSA-qmhq-mh7j-xr7c](https://github.com/advisories/GHSA-qmhq-mh7j-xr7c) and requires Node.js `>=20.19.0`.

⚠️ **node-db-connector@v7** does not come with its own redis driver anymore. It's up to dependent packages to install it if they use a redis connection.

### Downstream consumers (`node-db-connector@v8`)

Treat **v8** as a **major** upgrade. The public API (`init` / `close`, config shape) is largely unchanged, but services use **native MongoDB driver v7** objects exposed on the connector (`db.<alias>` is a `Db` from `mongodb@7`). MySQL and Redis paths are not affected by the `mongodb` bump, but v8 also fixes connection handling (see below).

Most upgrade failures come from an app that still depends on **`bson@6`** or **`mongodb@6`** directly: see [Duplicate `mongodb` / `bson` versions](#duplicate-mongodb--bson-versions).

#### What did not change

| Area | Status |
| - | - |
| **`init(configs, options)` / `close()`** | Same entry points and promise-based lifecycle. |
| **Config shape** | `connectionString`, `name`, `secret`, `mongoose`, multi-db `name: ['a','b']`, `dbName:alias` separator. |
| **MySQL** | Still via `promise-mysql`; no driver major change. |
| **Redis** | The app still installs **`redis`** itself (since connector v7). Connection behavior changed, see below. |
| **SCRAM + Atlas** | `mongodb+srv://…` with a **`secret`** holding username/password remains supported. |
| **Mongoose** | Still `mongoose: true` on a config plus the `mongoose` option passed to `init()`. |

#### Connection behavior

| Change | Detail |
| - | - |
| **`init()` rejects instead of hanging** | A failed AWS secret lookup or connection now rejects `init()` with the underlying error. In v7 it could stay pending forever. |
| **Redis `connect()`** | With `redis` v4+, v7 never called `client.connect()`: `init()` logged "connection OK" without connecting, and `close()` could hang. v8 calls `client.connect()` during `init()` (`db.<name>.isOpen` is `true` afterwards) and closes with `close()` (redis v5+) or `quit()` (v4). **Remove any `db.<name>.connect()` call** from your app: it throws "Socket already opened". Requires **`redis` v4+**. |
| **Redis initial connection** | Not retried: `init()` rejects if Redis is unreachable, with the socket error as the cause (e.g. `ECONNREFUSED`). The connection attempt times out after 5 seconds. Once connected, the client reconnects with backoff (up to 3 seconds between attempts). |
| **Redis db index** | A db index in the connection string (`redis://host:6379/2`) is now kept and selected. |
| **Mongoose errors** | A failed initial Mongoose connection rejects `init()` instead of raising an unhandled promise rejection that could crash the process. |
| **Non-JSON AWS secret** | Returns the raw string instead of throwing a `ReferenceError`. |
| **Partial failures** | When one connection fails, `init()` rejects only after the other connections have settled, so a following `close()` releases everything that did open. |

Official driver migration notes: [mongodb Node.js driver v7 changes](https://github.com/mongodb/node-mongodb-native/blob/main/etc/notes/CHANGES_7.0.0.md).

#### Package and runtime

| Change | Impact |
| - | - |
| **Semver** | Depend on **`node-db-connector@8`** (or pin explicitly). Do not treat this as a patch within v7. |
| **Node.js** | **`>=20.19.0`** required ([driver v7 requirement](https://github.com/mongodb/node-mongodb-native/blob/main/etc/notes/CHANGES_7.0.0.md)). Node 16, 18, and Node 20 before 20.19.0 are unsupported. |
| **Direct `mongodb` / `bson` deps** | Align with **`mongodb@^7.8.0`** (ideally `7.10.0`) and **`bson@7`** if your app imports them directly, to avoid duplicate driver versions. |
| **Mongoose** | If you pass `mongoose: true`, the connection uses **your** Mongoose and the `mongodb` driver it bundles, not the connector's. Upgrade to **Mongoose `>=9.12.0`** (bundles `mongodb ~7.8`) to be patched against GHSA-qmhq-mh7j-xr7c. The connector now closes Mongoose with the promise API, so Mongoose 7+ `disconnect()` workarounds can be removed. |

#### Duplicate `mongodb` / `bson` versions

Driver v7 **rejects BSON values** created with a different BSON major than its own. If your app depends on **`bson@6`** (or a direct **`mongodb@6`**) while the connector uses driver v7, writes typically fail with:

```text
BSONVersionError: Unsupported BSON version, bson types must be from bson 7.x.x
```

| Symptom | Cause | Fix |
| - | - | - |
| `BSONVersionError` on `updateOne` / `insertOne` / `bulkWrite` | App uses **`bson@6`** (or mixed majors) | Bump to **`"bson": "^7.3.4"`**, **or** drop `bson` and import `ObjectId` from **`mongodb`**. |
| `instanceof ObjectId` always false after reads | Two different `ObjectId` classes in one process | Use **one** source: `require('mongodb').ObjectId` or `bson@7` only. |
| Two `mongodb` majors in `npm ls` | Direct `"mongodb": "^6.x"` in the app's `package.json` | Set **`"mongodb": "^7.10.0"`**, or remove the direct dependency. |

Check each deployable package after installing:

```sh
npm ls node-db-connector mongodb bson
```

You should see a single `7.x` version for both `mongodb` and `bson`.

How much work an app needs depends on how it uses Mongo:

| App profile | Impact | What to change |
| - | - | - |
| MySQL / Redis only, or Mongo without constructing `ObjectId`s | Low | Bump the connector. |
| Imports `ObjectId` from `mongodb`, with no direct `mongodb` dependency | Low | Bump the connector. |
| Mongo only through Mongoose | Low | Bump the connector and upgrade Mongoose to `>=9.12.0`. No `bson` bump needed unless the app also requires `bson` directly; keep using `mongoose.Types.ObjectId`. |
| Direct `mongodb@6` dependency | Medium | Bump the connector and `mongodb` to `^7.10.0`. |
| Direct `bson@6` dependency, `ObjectId` built from `bson` | High | Bump the connector and `bson` to `^7.3.4`, and audit `instanceof ObjectId` code paths. |

#### Connector-specific config and `init`

| Change | Detail |
| - | - |
| **`secret` + `MONGODB-AWS`** | Driver v7 **rejects** username/password in the URI when `authMechanism=MONGODB-AWS`. This connector embeds `user:pass@` when a secret provides credentials—**that combination breaks**. Use IAM / AWS SDK credentials and a URI without embedded creds (e.g. `mongodb+srv://host/?authMechanism=MONGODB-AWS`). Install **`@aws-sdk/credential-providers`** in the app if you use MONGODB-AWS (required by the driver; not bundled here). |
| **`MONGODB-CR`** | Removed in driver v7; URIs with `authMechanism=MONGODB-CR` fail. |
| **Earlier connect failures** | Driver v7 runs a handshake on `connect()` even without auth—some misconfigurations fail during **`init()`** instead of on the first query. |
| **`mongodb+srv://`** | Still supported; SRV validation is **stricter** (security fix). Misconfigured or hostile SRV may fail where older drivers were vulnerable. |

#### MongoDB driver v7 (pass-through)

Applies to any code that uses `db.<alias>.collection(...)`, cursors, sessions, change streams, GridFS, etc.

**Dependencies and optional peers (only if you use the feature):**

- `@aws-sdk/credential-providers` **`^3.806.0`** — MONGODB-AWS
- `mongodb-client-encryption` **`^7.0.0`**, `kerberos` **`^7.0.0`**, `@mongodb-js/zstd` **`^7.0.0`**
- `gcp-metadata` **`^7.0.1`**, `socks` **`^2.8.6`**

**Behavior and API changes (audit downstream code):**

- **Cursors:** default `batchSize: 1000` on `getMore` **removed**—large reads may batch differently unless you set `batchSize`.
- **Change streams:** client no longer filters `$changeStream` options; invalid options return **server errors**.
- **`dropCollection`:** returns **`false`** when namespace not found instead of throwing.
- **`cursor.stream({ transform })`:** removed—use **`cursor.stream().map(...)`**.
- **Removed options / mechanisms:** e.g. `useNewUrlParser`, `useUnifiedTopology`, **MONGODB-CR**; assorted deprecated types and GridFS metadata fields (see [v7 changelog](https://github.com/mongodb/node-mongodb-native/blob/main/etc/notes/CHANGES_7.0.0.md)).
- **MONGODB-AWS:** no username/password in URI or client options; credentials via **AWS SDK** only; custom `AWS_CREDENTIAL_PROVIDER` takes highest precedence.
- **Errors:** encryption errors subclass `MongoError`; label `PoolRequstedRetry` renamed to `PoolRequestedRetry`.

#### BSON v7 (pass-through)

Driver v7 uses **bson@7**. Notable changes: [BSON v7.0.0 release](https://github.com/mongodb/js-bson/releases/tag/v7.0.0).

| Change | Migration |
| - | - |
| **`new ObjectId(number)`** | Use **`ObjectId.createFromTime(n)`** instead. |
| **Type checks** | Prefer **`value[bsonType]`** over `value._bsontype` where applicable. |

#### Code fixes

**Use a single `ObjectId` source.** With `bson@6` in the app and the connector on driver v7, this fails at write time:

```javascript
const { ObjectId } = require('bson') // package.json still on bson@6
await db.wtb.collection('items').updateOne({ _id: new ObjectId(id) }, { $set: doc }) // BSONVersionError
```

Fix it either by upgrading `bson`:

```javascript
const { ObjectId } = require('bson') // package.json: "bson": "^7.3.4"
```

or, preferably, by importing from the driver so there is only one copy:

```javascript
const { ObjectId } = require('mongodb')
```

**`instanceof ObjectId` after reads.** This common pattern breaks silently when `ObjectId` comes from a stale `bson@6`:

```javascript
ids = ids.map(x => !(x instanceof ObjectId) ? new ObjectId(x) : x)
```

Ids read through driver v7 are not instances of the `bson@6` class, so they get re-wrapped as `bson@6` values and the following write throws `BSONVersionError`. Make sure `ObjectId` comes from `bson@7` or `mongodb`.

#### Upgrade checklist

1. **Runtime:** use **Node.js `>=20.19.0`** in production, CI and local dev (Docker `FROM`, Lambda runtime, `.nvmrc`, etc.).
2. **Bump the connector:** set `"node-db-connector": "^8.0.0"`, run `npm install` and commit the updated lockfile.
3. **Align direct Mongo dependencies:**
   - if `package.json` lists `mongodb`, set it to `"^7.10.0"` (or remove it);
   - if the app requires `bson`, set it to `"^7.3.4"` or import `ObjectId` from `mongodb` instead;
   - run `npm ls node-db-connector mongodb bson` and confirm a single major per package.
4. **Mongoose:** if you use `mongoose: true`, upgrade to Mongoose `>=9.12.0` and check with `npm ls mongoose mongodb`.
5. **Redis:** remove any `db.<name>.connect()` call, and make sure `redis` is v4 or later.
6. **Startup code:** handle a rejected `init()` (log, then exit or retry) instead of relying on it never settling, and call `close()` to release connections that did open.
7. **Code and config audit:** search for `ObjectId(`, `require('bson')`, `instanceof ObjectId`, `MONGODB-AWS`, `MONGODB-CR`, `stream({ transform`, `dropCollection`, `useNewUrlParser`, reliance on the default cursor `batchSize`, and encryption / kerberos / zstd peers. Review Mongo configs that combine **`secret`** with **`authMechanism=MONGODB-AWS`**.
8. **Verify:** run `npm audit` and your tests, including `init()` / `close()` against **`mongodb://`** and **`mongodb+srv://`** targets. Exercise flows that read Mongo documents and write them back with `new ObjectId(...)` or `instanceof ObjectId`. A minimal smoke test:

   ```javascript
   const db = require('node-db-connector')
   await db.init([{ name: 'wtb', connectionString: process.env.MONGO_SRV, secret: process.env.MONGO_SECRET }])
   await db.wtb.collection('<known_collection>').findOne({})
   await db.close()
   ```

#### Rollout

1. Publish `node-db-connector@8.0.0` before consumer apps update their dependency.
2. In each app, bump the connector **and** fix duplicate `mongodb` / `bson` dependencies in the same deployment.
3. Upgrade low-impact apps first (MySQL / Redis only, Mongoose only, `ObjectId` from `mongodb`), then the high-impact ones (`bson@6` with heavy native Mongo use).

#### Quick reference

| Item | v8 value |
| - | - |
| Connector version | `^8.0.0` |
| Bundled native driver | `mongodb@7.10.0` |
| BSON (transitive) | `7.x` |
| Node.js | `>=20.19.0` |
| Mongoose (if used) | `>=9.12.0` |
| Redis (installed by the app) | `redis` v4+; the connector calls `connect()` itself |
| Security advisory | [GHSA-qmhq-mh7j-xr7c](https://github.com/advisories/GHSA-qmhq-mh7j-xr7c), fixed in `mongodb@7.8.0` |

References: [MongoDB Node.js driver 7.0.0 changes](https://github.com/mongodb/node-mongodb-native/blob/main/etc/notes/CHANGES_7.0.0.md), [BSON v7.0.0 release](https://github.com/mongodb/js-bson/releases/tag/v7.0.0).

## API

#### `init(configs, [options])`

Connects to the DBs defined in `configs`.  Returns a promise.  
Each database is accessible on the `node-db-connector` object.

If any connection fails, the promise rejects with a [`VError`](https://github.com/joyent/node-verror) whose message includes the underlying error (e.g. `Mysql/cms connection error: ...`). It rejects only once every connection has succeeded or failed, so calling `close()` afterwards releases the connections that did open.

Note: the Mongoose config is removed from the `configs` array you pass in.

##### Parameters

**configs**  
Type: Array of objects. Mandatory, no default.

Lists the databases to connect to. Each element is an object with the following properties:  

name | type | mandatory | description
-|-|-|-
connectionString | `string` | ✓ | the connection string to connect to the DB. Supported schemes: `mongodb://`, `mongodb+srv://`, `mysql://`, `redis://`.  
name | `string` or `string[]` | ✓ for MySQL, Redis and Mongoose | Name the database will be referenced after. If not provided for Mongo, the database is referenced after the db name provided in the connection string.<br>For Mongo DBs, the property can be an array of strings. The first value will reference the main db (the one  in the connection string). The other values must be the names of other databases the connection string gives access to.<br>For Mongoose, `name` is needed for `close()` to disconnect it.  
secret | `string` | | Id of the AWS secret that stores credentials.  
mongoose | `true` or `object` | | Connect this Mongo DB through Mongoose instead of the native driver (the `mongoose` option must be passed to `init()`). An object is passed as options to `mongoose.connect()`. Only the first config with `mongoose` uses Mongoose; any others are connected with the native driver.

Secrets are expected to be valid JSON with `username`, `password` and (optionally) `authdb`. If a secret is used and provides all 3 fields, the connection string only needs to include the protocol, host and options. A secret that is not JSON is ignored, and the credentials from the connection string are kept.

Secret values are inserted into the connection string as-is. A username or password containing URI-reserved characters (`@ : / ? # %`) must be stored percent-encoded in the secret.

With `authMechanism=MONGODB-AWS`, do not use a secret with `username`/`password`: driver v7 rejects credentials in the URI for that mechanism.

Examples:

````javascript
    {
       connectionString: 'mongodb://internal.prod-critical-db.com?readPreference=primary',
       secret: 'db-admin-sensitive-credentials'
    }
    {
       connectionString: 'mongodb://192.168.6.9:27017/wtb',
       secret: 'my-secret-with-credentials'
    },
    {
       name: 'dashboard',
       connectionString: 'mongodb://user:pwd@192.168.6.9:27017/dashboard',
       mongoose: true
    },
    {
      name: 'wtb-dev',
      connectionString: 'mongodb://user:pwd@localhost:27017/wtb'
    },
    {
      name: ['wtb', 'catalog'],
      connectionString: 'mongodb://user:pwd@192.168.6.9:27017/wtb'
    },
    {
      name: 'cms',
      connectionString: 'mysql://user:pwd@192.168.6.9:3306/prd_cms'
    },
    {
      name: 'redis',
      connectionString: 'redis://192.168.6.9:6379'
    },
    {
      name: 'cache',
      connectionString: 'redis://192.168.6.9:6379/2' // db index 2
    }
````

If you need to alias a DB, use the `dbName:alias` syntax, where *dbName* is the real name of the database, and *alias* is the name you want to use. This is useful to avoid conflicts when you need to connect to 2 different databases with the same name.

````javascript
    {name: 'wtb:source', connectionString: 'mongodb://...'}
````
Allows you to use *`db.source`* to query the *`wtb`* database.


**options**  
Type: object

Available options:  
- *mongoose* `object`: the mongoose instance. Mandatory if Mongoose is used for a connection.
- *logger* `object`: a logger object. Must provide `info` and `error` methods. Default to `console`.
- *separator* `string`: separator to specify an alias for db name. Default `':'`


#### `close()`

Closes all connections. Returns a promise that always resolves: close errors are logged, not thrown. Mongo aliases are removed from the connector object.

## Example

````javascript
    const db = require('node-db-connector'),
          configs = [{
            name: ['wtb', 'catalog'],
            connectionString: 'mongodb://user:pwd@192.168.6.9:27017/wtb'
          }]

    try{      
      await db.init(configs, {})    
      console.log('DBs connections OK')

      const users = await db.wtb.collection('users').find().toArray()    
      const products = await db.catalog.collection('products').findOne({_id: 42})    

      await db.close()
      console.log('All DBs closed')
    }
    catch(err){
      console.error('Aargh :(\n' + err)
    }
````

## Tests

Tests use the built-in [`node:test`](https://nodejs.org/api/test.html) runner.

### Unit tests

```sh
npm test
```

No database, Docker or AWS access needed. AWS Secrets Manager calls are mocked.

### Integration tests

```sh
npm run test:integration
```

Integration tests use [Testcontainers](https://node.testcontainers.org/) to start throwaway MySQL 8.0, Redis 7 and MongoDB 7 containers, so they need no staging access and no config file. Containers are stopped at the end of the run (`docker ps` should show nothing left).

Requirements:

- **Docker** must be running (Docker Desktop, Colima, Rancher Desktop, etc.).
- **Node.js `>=22.22`**, required by Testcontainers v12. The library itself still supports Node `>=20.19.0`, and the unit tests run on Node 20.
- With **Colima**, point Testcontainers at the Colima socket:

  ```sh
  export DOCKER_HOST=unix://$HOME/.colima/default/docker.sock
  export TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE=/var/run/docker.sock
  ```

- On **Linux**, your user must be able to run `docker` without `sudo` (member of the `docker` group, or rootless Docker with `DOCKER_HOST` set).
- If the Testcontainers cleanup container (Ryuk) cannot start on your Docker setup, set `TESTCONTAINERS_RYUK_DISABLED=true`. The tests still stop their containers.
- The images (`mongo:7`, `mysql:8.0`, `redis:7-alpine`) have native arm64 builds, so Apple Silicon needs no emulation.

Tests against a real AWS secret are skipped unless AWS env vars are set (`AWS_REGION` plus credentials, e.g. `AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY` or `AWS_PROFILE`).

### Continuous integration

Every pull request and push to `master` runs, via GitHub Actions (`.github/workflows/tests.yml`):

- unit tests on Node 20.19.0, 22 and 24
- `npm audit --omit=dev --audit-level=high`, which fails on high or critical vulnerabilities in runtime dependencies
- integration tests on Node 22

A unit test also fails if the installed `mongodb` driver is older than 7.8.0, the first version patched against GHSA-qmhq-mh7j-xr7c.
