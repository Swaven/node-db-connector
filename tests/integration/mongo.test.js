'use strict'

const {describe, it, before, after, afterEach} = require('node:test')
const assert = require('node:assert/strict')
const {MongoDBContainer} = require('@testcontainers/mongodb')
const {freshConnector, silentLogger} = require('../helpers.js')

const CONTAINER_TIMEOUT = 5 * 60 * 1000

describe('Mongo', () => {
  let container, db
  // the container runs a single-node replica set advertised on its internal hostname
  const cs = (dbName) => `${container.getConnectionString()}/${dbName}?directConnection=true`

  before(async () => {
    container = await new MongoDBContainer('mongo:7').start()
  }, {timeout: CONTAINER_TIMEOUT})

  after(async () => {
    await container?.stop()
  }, {timeout: CONTAINER_TIMEOUT})

  // an open client keeps the test process alive: always close, even when an assertion failed
  afterEach(() => db?.close())

  it('references the db from the connection string when no name is given', async () => {
    db = freshConnector()
    await db.init([{connectionString: cs('wtb')}], {logger: silentLogger})

    assert.equal(db.wtb.databaseName, 'wtb')
    assert.equal((await db.wtb.command({ping: 1})).ok, 1)

    await db.close()
    assert.equal(db.wtb, undefined)
  })

  it('references multiple dbs and aliases on one client', async () => {
    db = freshConnector()
    await db.init([{name: ['wtb', 'catalog:cat'], connectionString: cs('wtb')}], {logger: silentLogger})

    assert.equal(db.wtb.databaseName, 'wtb')
    assert.equal(db.cat.databaseName, 'catalog')
    assert.equal(db.catalog, undefined)

    await db.cat.collection('products').insertOne({_id: 42})
    assert.deepEqual(await db.cat.collection('products').findOne({_id: 42}), {_id: 42})

    await db.close()
    assert.equal(db.cat, undefined)
  })

  it('supports a custom alias separator', async () => {
    db = freshConnector()
    await db.init([{name: 'wtb|source', connectionString: cs('wtb')}], {logger: silentLogger, separator: '|'})

    assert.equal(db.source.databaseName, 'wtb')
  })

  it('rejects duplicate aliases', async () => {
    db = freshConnector()
    await assert.rejects(
      db.init([
        {name: 'wtb:shared', connectionString: cs('wtb')},
        {name: 'catalog:shared', connectionString: cs('catalog')}
      ], {logger: silentLogger}),
      /Cannot have multiple connections to alias shared/
    )
  })
})
