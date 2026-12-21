'use strict'

const {describe, it, before, after, afterEach, mock} = require('node:test')
const assert = require('node:assert/strict')
const {MySqlContainer} = require('@testcontainers/mysql')
const secretMgr = require('../../src/aws-secrets.js')
const {freshConnector, silentLogger} = require('../helpers.js')

const CONTAINER_TIMEOUT = 5 * 60 * 1000

describe('MySQL', () => {
  let container, db

  before(async () => {
    // promise-mysql (mysql package) cannot authenticate with caching_sha2_password
    container = await new MySqlContainer('mysql:8.0')
      .withCommand(['--default-authentication-plugin=mysql_native_password'])
      .start()
  }, {timeout: CONTAINER_TIMEOUT})

  after(async () => {
    await container?.stop()
  }, {timeout: CONTAINER_TIMEOUT})

  // an open pool keeps the test process alive: always close, even when an assertion failed
  afterEach(async () => {
    mock.restoreAll()
    await db?.close()
  })

  it('connects, queries and closes', async () => {
    db = freshConnector()
    await db.init([{name: 'cms', connectionString: container.getConnectionUri()}], {logger: silentLogger})

    const rows = await db.cms.query('SELECT 1 AS ok')
    assert.equal(rows[0].ok, 1)

    const pool = db.cms
    await db.close()
    await assert.rejects(pool.query('SELECT 1'), /Pool is closed/)
  })

  it('connects with credentials from a secret', async () => {
    mock.method(secretMgr, 'getSecret', async () => ({
      username: container.getUsername(),
      password: container.getUserPassword()
    }))

    db = freshConnector()
    await db.init([{
      name: 'cms',
      connectionString: `mysql://${container.getHost()}:${container.getPort()}/${container.getDatabase()}`,
      secret: 'mysql-secret'
    }], {logger: silentLogger})

    const rows = await db.cms.query('SELECT DATABASE() AS name')
    assert.equal(rows[0].name, container.getDatabase())
  })

  it('rejects with wrong credentials', async () => {
    db = freshConnector()
    const cs = `mysql://${container.getUsername()}:wrong@${container.getHost()}:${container.getPort()}/${container.getDatabase()}`

    await assert.rejects(
      db.init([{name: 'cms', connectionString: cs}], {logger: silentLogger}),
      /Mysql\/cms connection error.*Access denied/
    )
  })
})
