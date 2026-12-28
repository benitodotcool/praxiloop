#!/usr/bin/env node
/// <reference types="node" />
import {encode} from './encode.ts'
import {HELP, readCommand, UsageError} from './options.ts'

process.once('SIGINT', () => process.exit(130))

try {
  const command = readCommand(process.argv.slice(2))
  if (!command) console.log(HELP)
  else process.exitCode = (await encode(command, console.log)) ? 1 : 0
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  if (error instanceof UsageError) console.error('\nSee praxiloop --help')
  process.exitCode = 1
}
