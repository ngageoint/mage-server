import { entityNotFound, entityNotUnique, infrastructureError } from '../app.api/app.api.errors'
import { RoleRepository } from '../entities/authorization/entities.authorization'
import { MageEventId } from '../entities/events/entities.events'
import { TeamId } from '../entities/teams/entities.teams'
import { UserAccountSeed, UserId, UserRepository } from '../entities/users/entities.users'
import {
  AuthenticationBindingRepository,
  createEnrollmentCandidateUser,
  IdentityProviderAccount, IdentityProviderRepository, UserEnrollmentPolicy
} from './ingress.entities'
import { EnrollmentResult, EnrollmentService } from './ingress.services.api'

// TODO: users-next: these two user assignment functions could move to a shared application service
export interface AssignTeamMember {
  (member: UserId, team: TeamId): Promise<boolean>
}

export interface AssignEventParticipant {
  (participant: UserId, mageEvent: MageEventId): Promise<boolean>
}

function mergeEnrollmentPolicies(idpPolicy: UserEnrollmentPolicy, policyOverride: Partial<UserEnrollmentPolicy>): UserEnrollmentPolicy {
  return {
    accountApprovalRequired: typeof policyOverride.accountApprovalRequired === 'boolean' ? policyOverride.accountApprovalRequired : idpPolicy.accountApprovalRequired,
    assignRole: typeof policyOverride.assignRole === 'string' ? policyOverride.assignRole : idpPolicy.assignRole,
    assignToTeams: Array.isArray(policyOverride.assignToTeams) ? [...policyOverride.assignToTeams] : [...idpPolicy.assignToTeams],
    assignToEvents: Array.isArray(policyOverride.assignToEvents) ? [...policyOverride.assignToEvents] : [...idpPolicy.assignToEvents],
  }
}

export function createEnrollmentService(userRepo: UserRepository, roleRepo: RoleRepository, idpRepo: IdentityProviderRepository, authBindingRepo: AuthenticationBindingRepository, assignEventParticipant: AssignEventParticipant, assignTeamMember: AssignTeamMember): EnrollmentService {
  return async function processNewUserEnrollment(idpName: string, idpAccount: IdentityProviderAccount, policyOverride?: Partial<UserEnrollmentPolicy>): Promise<EnrollmentResult> {
    const idp = await idpRepo.findIdpByName(idpName)
    if (!idp) {
      return { enrolled: false, error: entityNotFound(idpName, 'IdentityProvider') }
    }
    const policy = mergeEnrollmentPolicies(idp.userEnrollmentPolicy, policyOverride || {})
    const role = await roleRepo.findById(policy.assignRole)
    if (!role) {
      return { enrolled: false, error: entityNotFound(policy.assignRole, 'Role') }
    }
    // TODO: users-next: proper audit log with winston logger
    console.info(`enrolling new user account ${idpAccount.username} from identity provider ${idp.name}`)
    const candidate = createEnrollmentCandidateUser(idpAccount, idp)
    const seed = UserAccountSeed.prepare(candidate)
    const created = await userRepo.createUser(seed)
    if (created.error) {
      // TODO: handle with return error
      return { enrolled: false, error: entityNotUnique('User', created.error.message) }
    }
    const mageAccount = created.user
    const now = new Date()
    const authBinding = await authBindingRepo.saveBindingIdentity(
      mageAccount.id,
      {
        idpId: idp.id,
        idpAccountId: idpAccount.idpAccountId || idpAccount.username,
        created: now,
        updated: now,
      }
    )
    if (authBinding instanceof Error) {
      return { enrolled: false, error: infrastructureError('error creating authentication binding') }
    }
    const { assignToTeams, assignToEvents } = idp.userEnrollmentPolicy
    const assignEnrolledToTeam = (teamId: TeamId): Promise<{ teamId: TeamId, assigned: boolean }> => {
      return assignTeamMember(mageAccount.id, teamId)
        .then(assigned => ({ teamId, assigned }))
        .catch(err => {
          console.error(`error assigning enrolled user ${mageAccount.username} to team ${teamId}`, err)
          return { teamId, assigned: false, err }
        })
    }
    const assignEnrolledToEvent = (eventId: MageEventId): Promise<{ eventId: MageEventId, assigned: boolean }> => {
      return assignEventParticipant(mageAccount.id, eventId)
        .then(assigned => ({ eventId, assigned }))
        .catch(err => {
          console.error(`error looking up implicit team for event ${eventId} while enrolling user ${mageAccount.username}`, err)
          return { eventId, assigned: false, err }
        })
    }
    const assignments = await Promise.all([ ...assignToTeams.map(assignEnrolledToTeam), ...assignToEvents.map(assignEnrolledToEvent) ])
    console.info(`enrolled user with membership assignments`, assignments)
    return {
      enrolled: { mageAccount, role, authBinding, idp },
      error: false
    }
  }
}
