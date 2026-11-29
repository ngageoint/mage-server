import mongoose, { HydratedDocument } from 'mongoose'
import { TeamId } from '../entities/teams/entities.teams'
import { UserId } from '../entities/users/entities.users'
import User from './user'
import { UserDocument } from "../adapters/users/adapters.users.db.mongoose";

export interface TeamDocument {
  _id: mongoose.Types.ObjectId
  id: string
  name: string
  description: string
  teamEventId: number
  userIds: [mongoose.Types.ObjectId | UserDocument],
  acl: object
}

export type TeamModel = mongoose.Model<TeamDocument>
export declare const Model: TeamModel
export function userHasAclPermission(team: any, userId: any, permission: any): any;
export function getTeamById(id: any, options: any, callback: any): void;
export function getMembers(teamId: any, options: any): Promise<{
    pageSize: any;
    pageIndex: any;
    items: User.UserDocument[];
} | null>;
export function getNonMembers(teamId: any, options: any): Promise<{
    pageSize: any;
    pageIndex: any;
    items: User.UserDocument[];
} | null>;
export function teamsForUserInEvent(user: any, event: any, callback: any): void;
export function count(options: any, callback: any): void;
export function getTeams(options: any, callback: any): void;
export function createTeam(team: any, user: any, callback: any): void;
export function createTeamForEvent(event: any, user: any, callback: any): void;
export function getTeamForEvent(event: { _id: number }): Promise<HydratedDocument<TeamDocument> | null>;
export function updateTeam(id: any, update: any, callback: any): void;
export function deleteTeam(team: any, callback: any): void;
export function addUser(team: {  _id: TeamId | mongoose.Types.ObjectId }, user: { id: UserId | mongoose.Types.ObjectId }): Promise<HydratedDocument<TeamDocument> | null>;
export function removeUser(team: any, user: any, callback: any): void;
export function updateUserInAcl(teamId: any, userId: any, role: any, callback: any): any;
export function removeUserFromAcl(teamId: any, userId: any, callback: any): void;
export function removeUserFromAllAcls(user: any, callback: any): void;
