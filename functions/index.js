
const { onCall, HttpsError } =
  require("firebase-functions/v2/https");

const { initializeApp } =
  require("firebase-admin/app");

const { getFirestore } =
  require("firebase-admin/firestore");

initializeApp();

const db = getFirestore();

exports.verifyStudent = onCall(
  {
    region: "africa-south1",
    maxInstances: 3
  },
  async (request) => {

    const code = String(
      request.data?.schoolCode || ""
    ).trim();

    const admission = String(
      request.data?.admissionNumber || ""
    ).trim();

    if (
      !code ||
      !admission ||
      code.length > 30 ||
      admission.length > 50
    ) {
      throw new HttpsError(
        "invalid-argument",
        "Enter school code and admission number."
      );
    }

    try {

      // 1. CHECK SCHOOL CODE
      const codeSnap = await db
        .collection("PublicSchoolCodes")
        .doc(code)
        .get();

      if (
        !codeSnap.exists ||
        codeSnap.data().active !== true
      ) {
        throw new HttpsError(
          "not-found",
          "Invalid or inactive school code."
        );
      }

      const schoolId = codeSnap.data().schoolId;

      if (!schoolId) {
        throw new HttpsError(
          "failed-precondition",
          "School configuration is incomplete."
        );
      }

      // 2. CHECK SCHOOL STATUS
      const schoolSnap = await db
        .collection("Schools")
        .doc(schoolId)
        .get();

      if (
        !schoolSnap.exists ||
        schoolSnap.data().status !== "active"
      ) {
        throw new HttpsError(
          "failed-precondition",
          "School is not active."
        );
      }

      // 3. FIND REGISTERED STUDENT
      const votersRef = db.collection("Voters");

      let voterSnap = await votersRef
        .where("schoolId", "==", schoolId)
        .where("admissionNumber", "==", admission)
        .limit(2)
        .get();

      // Support existing voter document ID format
      if (voterSnap.empty) {

        const possibleIds = [
          schoolId + "_" + admission,
          encodeURIComponent(
            schoolId + "_" + admission
          )
        ];

        for (const id of [...new Set(possibleIds)]) {

          const possibleVoter = await votersRef
            .doc(id)
            .get();

          if (
            possibleVoter.exists &&
            possibleVoter.data().schoolId === schoolId &&
            possibleVoter.data().admissionNumber === admission
          ) {
            voterSnap = {
              empty: false,
              docs: [possibleVoter]
            };
            break;
          }
        }
      }

      if (voterSnap.empty) {
        throw new HttpsError(
          "not-found",
          "Admission number is not registered."
        );
      }

      if (voterSnap.docs.length !== 1) {
        throw new HttpsError(
          "failed-precondition",
          "Student record needs administrator review."
        );
      }

      const voter = voterSnap.docs[0].data();

      if (voter.active === false) {
        throw new HttpsError(
          "permission-denied",
          "Student registration is inactive."
        );
      }

      // 4. GET OPEN ELECTIONS
      const electionSnap = await db
        .collection("Elections")
        .where("schoolId", "==", schoolId)
        .where("status", "==", "open")
        .get();

      const elections = electionSnap.docs.map(item => ({
        id: item.id,
        title: item.data().title || "School Election"
      }));

      // Return limited information only
      return {
        verified: true,
        schoolName:
          schoolSnap.data().name ||
          codeSnap.data().schoolName ||
          "School",
        elections: elections
      };

    } catch (error) {

      if (error instanceof HttpsError) {
        throw error;
      }

      console.error("Verification error:", error);

      throw new HttpsError(
        "internal",
        "Verification failed. Please try again."
      );
    }
  }
);
