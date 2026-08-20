import { test } from "node:test"
import assert from "node:assert/strict"
import { canAuthorCreateRequestOnPremise, type ContractLookup } from "../lib/auth-server"

function makeMockDb(activeContractExists: boolean): ContractLookup {
  return {
    contract: {
      findFirst: async (args) => {
        assert.equal(args.where.status, "ACTIVE")
        return activeContractExists ? { id: "contract-1" } : null
      },
    },
  }
}

test("tenant WITHOUT an active contract on the premise is denied", async () => {
  const allowed = await canAuthorCreateRequestOnPremise(
    makeMockDb(false),
    { id: "tenant-1", role: "TENANT" },
    { id: "premise-1", landlordId: "landlord-1" },
  )

  assert.equal(allowed, false)
})

test("tenant WITH an active contract on the premise is allowed", async () => {
  const allowed = await canAuthorCreateRequestOnPremise(
    makeMockDb(true),
    { id: "tenant-1", role: "TENANT" },
    { id: "premise-1", landlordId: "landlord-1" },
  )

  assert.equal(allowed, true)
})

test("LEAD role is denied without an active contract", async () => {
  const allowed = await canAuthorCreateRequestOnPremise(
    makeMockDb(false),
    { id: "lead-1", role: "LEAD" },
    { id: "premise-1", landlordId: "landlord-1" },
  )

  assert.equal(allowed, false)
})

test("landlord who owns the building is allowed without a contract lookup", async () => {
  let dbWasCalled = false
  const db: ContractLookup = {
    contract: {
      findFirst: async () => {
        dbWasCalled = true
        return null
      },
    },
  }

  const allowed = await canAuthorCreateRequestOnPremise(
    db,
    { id: "landlord-1", role: "LANDLORD" },
    { id: "premise-1", landlordId: "landlord-1" },
  )

  assert.equal(allowed, true)
  assert.equal(dbWasCalled, false)
})

test("landlord who does NOT own the building is denied", async () => {
  const allowed = await canAuthorCreateRequestOnPremise(
    makeMockDb(false),
    { id: "landlord-2", role: "LANDLORD" },
    { id: "premise-1", landlordId: "landlord-1" },
  )

  assert.equal(allowed, false)
})

test("ADMIN and EMPLOYEE bypass the contract check entirely", async () => {
  let dbWasCalled = false
  const db: ContractLookup = {
    contract: {
      findFirst: async () => {
        dbWasCalled = true
        return null
      },
    },
  }

  const adminAllowed = await canAuthorCreateRequestOnPremise(
    db,
    { id: "admin-1", role: "ADMIN" },
    { id: "premise-1", landlordId: "landlord-1" },
  )
  const employeeAllowed = await canAuthorCreateRequestOnPremise(
    db,
    { id: "employee-1", role: "EMPLOYEE" },
    { id: "premise-1", landlordId: "landlord-1" },
  )

  assert.equal(adminAllowed, true)
  assert.equal(employeeAllowed, true)
  assert.equal(dbWasCalled, false)
})
