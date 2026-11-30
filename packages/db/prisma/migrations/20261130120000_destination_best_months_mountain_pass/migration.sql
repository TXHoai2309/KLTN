-- Reference itineraries spec Q9/Q11: best months and mountain-pass flag.
ALTER TABLE "destination" ADD COLUMN "bestMonths" INTEGER[] DEFAULT ARRAY[]::INTEGER[];
ALTER TABLE "destination" ADD COLUMN "isMountainPass" BOOLEAN NOT NULL DEFAULT false;
