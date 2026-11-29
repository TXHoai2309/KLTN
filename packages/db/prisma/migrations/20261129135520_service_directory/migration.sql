-- CreateEnum
CREATE TYPE "ServiceKind" AS ENUM ('BUS_OPERATOR', 'CAR_SELF_DRIVE', 'CAR_WITH_DRIVER', 'MOTORBIKE_RENTAL', 'BOAT', 'LIMOUSINE');

-- CreateEnum
CREATE TYPE "ServiceVisibility" AS ENUM ('VISIBLE', 'HIDDEN');

-- CreateTable
CREATE TABLE "service_directory_entry" (
    "id" TEXT NOT NULL,
    "kind" "ServiceKind" NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "area" VARCHAR(100) NOT NULL,
    "url" VARCHAR(2000),
    "phone" VARCHAR(40),
    "schedule" VARCHAR(500),
    "vehicleType" VARCHAR(200),
    "priceNote" VARCHAR(300),
    "pickupPoint" VARCHAR(300),
    "pickupLatitude" DOUBLE PRECISION,
    "pickupLongitude" DOUBLE PRECISION,
    "verifiedOn" DATE NOT NULL,
    "visibility" "ServiceVisibility" NOT NULL DEFAULT 'HIDDEN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "service_directory_entry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "service_directory_entry_kind_visibility_idx" ON "service_directory_entry"("kind", "visibility");

-- CreateIndex
CREATE INDEX "service_directory_entry_area_idx" ON "service_directory_entry"("area");
