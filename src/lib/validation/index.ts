import * as z from "zod";
import { validateMediaFiles } from "../postMedia.ts";
import { postSaveErrorMessage } from "../postErrors.ts";

const PhotoFiles = z
  .array(
    z.custom<File>(
      (file) =>
        typeof File !== "undefined" && file instanceof File && file.size > 0 && file.type.startsWith("image/"),
      { message: "Choose a valid photo." }
    )
  )
  .max(1, { message: "Choose one photo." });

const MediaFileArray = z.array(z.custom<File>(
  (file) => typeof File !== "undefined" && file instanceof File && file.size > 0,
  { message: "Choose a valid photo or video that is not empty." }
));
const validatePostMedia = (files: File[], context: z.RefinementCtx) => {
  if (!files.every((file) => typeof File !== "undefined" && file instanceof File)) return;
  try {
    validateMediaFiles(files);
  } catch (error) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: postSaveErrorMessage(error, "Create") });
  }
};
const MediaFiles = MediaFileArray.superRefine(validatePostMedia);

// ============================================================
// USER
// ============================================================
export const SignupValidation = z.object({
  name: z.string().min(2, { message: "Name must be at least 2 characters." }),
  username: z
    .string()
    .min(2, { message: "Name must be at least 2 characters." }),
  email: z.string().email(),
  password: z
    .string()
    .min(8, { message: "Password must be at least 8 characters." }),
});

export const SigninValidation = z.object({
  email: z.string().email(),
  password: z
    .string()
    .min(8, { message: "Password must be at least 8 characters." }),
});

export const CompleteProfileValidation = SignupValidation.extend({
  password: z.string(),
});

export const ForgotPasswordValidation = z.object({
  email: z.string().trim().email(),
});

export const ResetPasswordValidation = z
  .object({
    password: z.string().min(8, { message: "Use at least 8 characters." }),
    passwordAgain: z.string(),
  })
  .refine((value) => value.password === value.passwordAgain, {
    path: ["passwordAgain"],
    message: "Passwords must match.",
  });

export const ProfileValidation = z.object({
  file: PhotoFiles,
  name: z.string().min(2, { message: "Name must be at least 2 characters." }),
  username: z
    .string()
    .min(2, { message: "Name must be at least 2 characters." }),
  email: z.string().email(),
  bio: z.string(),
});

// ============================================================
// POST
// ============================================================
export const PostValidation = z.object({
  caption: z
    .string()
    .min(5, { message: "Minimum 5 characters." })
    .max(2200, { message: "Maximum 2,200 caracters" }),
  file: MediaFiles,
  location: z
    .string()
    .min(1, { message: "This field is required" })
    .max(1000, { message: "Maximum 1000 characters." }),
  tags: z.string(),
});

export const CreatePostValidation = PostValidation.extend({
  file: MediaFileArray.min(1, { message: "Choose photos or a video for your post." }).superRefine(validatePostMedia),
});
