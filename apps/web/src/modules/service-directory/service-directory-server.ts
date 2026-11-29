import "server-only";
import { db } from "@/services";
import { authorizationDependencies } from "@/server/authorization/server";
import type { ServiceDirectoryDependencies } from "./service-directory-service";
export const serviceDirectoryDependencies: ServiceDirectoryDependencies = { ...authorizationDependencies, database: db };
