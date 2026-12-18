import mongoose from 'mongoose'
import { Role } from '../entities/authorization/entities.authorization'
import { UserIcon, Avatar, Phone } from '../entities/users/entities.users'
import { Authentication } from '../entities/authentication/entities.authentication'


export interface UserDocument {
  _id: mongoose.Types.ObjectId
  username: string
  displayName: string
  email?: string
  phones: Phone[]
  avatar: Partial<Avatar> | null
  icon: Partial<UserIcon> | null
  active: boolean
  enabled: boolean
  roleId: mongoose.Types.ObjectId
  status?: string
  recentEventIds: number[]
  createdAt: Date
  lastUpdated: Date
}


// TODO: this probably needs an update now with new authentication changes
export type UserJson = Omit<UserDocument, '_id' | 'avatar' | 'roleId'>
  & {
    id: mongoose.Types.ObjectId,
    icon: Omit<UserIcon, 'relativePath'>,
    avatarUrl?: string,
  }
  & (RolePopulated | RoleReferenced)
  & AuthenticationPopulated

export declare const Model: mongoose.Model<UserDocument>
export type UserModelInstance = mongoose.HydratedDocument<UserDocument>
export declare const Schema: mongoose.Schema<UserDocument>

export function getUserById(id: mongoose.Types.ObjectId): Promise<UserModelInstance | null>
export function getUserById(id: mongoose.Types.ObjectId, callback: (err: null | any, result: UserModelInstance | null) => any): void
/**
 * Find the user whose authentication references the given identity provider, the strategy, and account ID.
 */
export function getUserByAuthenticationStrategy(strategy: { _id: mongoose.Types.ObjectId }, idpAccountId: string, callback: (err: null | any, result: UserModelInstance | null) => any): void
/**
 * Create the user, and then the authentication that references the user.
 */
export function createUser(user: UserCreateAttrs, callback: (err: null | any, result?: UserModelInstance) => any): void
export function deleteUser(user: UserModelInstance, callback: (err: null | any, result?: UserModelInstance) => any): void

export type UserCreateAttrs = Pick<UserDocument, 'username' | 'displayName'>
  & Partial<Pick<UserDocument, 'email' | 'phones' | 'active' | 'avatar' | 'icon'>>
  & {
    roleId: mongoose.Types.ObjectId | string,
    authentication: { idpAccountId: string, idpId?: mongoose.Types.ObjectId | null },
  }

type RoleReferenced = {
  roleId: string,
  role?: never
}

type RolePopulated = {
  roleId?: never,
  role: Role
}

/**
 * The authentication is present only if the user document populated the authentication and the authentication exists.
 */
type AuthenticationPopulated = {
  authentication?: Authentication
}


