'use strict'

const path = require('node:path')

const connectorPath = path.resolve(__dirname, '../src/index.js')

// src/index.js exports a singleton: reload it so each test starts from a clean state
function freshConnector(){
  delete require.cache[connectorPath]
  return require(connectorPath)
}

const silentLogger = {info(){}, error(){}}

const hasAwsEnv = Boolean(process.env.AWS_REGION &&
  (process.env.AWS_ACCESS_KEY_ID || process.env.AWS_PROFILE || process.env.AWS_WEB_IDENTITY_TOKEN_FILE))

// localhost port nothing listens on
const UNREACHABLE_HOST = '127.0.0.1:1'

module.exports = {freshConnector, silentLogger, hasAwsEnv, UNREACHABLE_HOST}
