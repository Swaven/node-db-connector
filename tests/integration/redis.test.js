'use strict'

const {describe, it, before, after, afterEach} = require('node:test')
const assert = require('node:assert/strict')
const {RedisContainer} = require('@testcontainers/redis')
const {freshConnector, silentLogger} = require('../helpers.js')

const CONTAINER_TIMEOUT = 5 * 60 * 1000

describe('Redis', () => {
  let container, db

  before(async () => {
    container = await new RedisContainer('redis:7-alpine').start()
  }, {timeout: CONTAINER_TIMEOUT})

  after(async () => {
    await container?.stop()
  }, {timeout: CONTAINER_TIMEOUT})

  // an open client keeps the test process alive: always close, even when an assertion failed
  afterEach(() => db?.close())

  it('connects, pings and closes', async () => {
    db = freshConnector()
    await db.init([{name: 'cache', connectionString: container.getConnectionUrl()}], {logger: silentLogger})

    const client = db.cache
    assert.equal(client.isOpen, true)
    assert.equal(await client.ping(), 'PONG')

    await db.close()
    assert.equal(client.isOpen, false)
  })

  it('selects the db index from the connection string', async () => {
    db = freshConnector()
    await db.init([{name: 'cache', connectionString: `${container.getConnectionUrl()}/3`}], {logger: silentLogger})

    await db.cache.set('node-db-connector:test', 'db3')
    const value = await container.executeCliCmd('-n', ['3', 'get', 'node-db-connector:test'])
    assert.equal(value.trim(), 'db3')
  })

  it('rejects once the server is gone', async () => {
    const url = container.getConnectionUrl()
    await container.stop()
    container = null

    db = freshConnector()
    await assert.rejects(
      db.init([{name: 'cache', connectionString: url}], {logger: silentLogger}),
      /Redis\/cache connection error/
    )
  })
})
