module.exports = function (app, security) {
  const api = require("../api"),
    log = require("winston"),
    archiver = require("archiver"),
    path = require("path"),
    environment = require("../environment/env"),
    { default: turfCentroid } = require("@turf/centroid"),
    observationXform = require("../transformers/observation"),
    { userRoleHasPermission } = require('../permissions/permissions.role-based.base'),
    { defaultEventPermissionsService: eventPermissions} = require("../permissions/permissions.events");

  function transformOptions(req) {
    return {
      event: req.event,
      path: req.getPath().match(/(.*observations)/)[0],
    };
  }

  async function validateObservationReadAccess(req, res, next) {
    if (userRoleHasPermission(req.user, "READ_OBSERVATION_ALL")) {
      return next();
    }
    if (userRoleHasPermission(req.user, "READ_OBSERVATION_EVENT")) {
      // Make sure I am part of this event
      const hasPermission = await eventPermissions.userHasEventPermission(
        req.event,
        req.user.id,
        "read"
      );
      if (hasPermission) {
        return next();
      }
    }
    res.sendStatus(403);
  }

  function authorizeEventAccess(collectionPermission, aclPermission) {
    return async function (req, res, next) {
      if (userRoleHasPermission(req.user, collectionPermission)) {
        return next();
      }
      const hasPermission = await eventPermissions.userHasEventPermission(
        req.event,
        req.user.id,
        aclPermission
      );
      if (hasPermission) {
        return next();
      }
      res.sendStatus(403);
    };
  }

  async function authorizeDeleteAccess(req, res, next) {
    if (userRoleHasPermission(req.user, "UPDATE_EVENT")) {
      return next();
    }
    if (req.user._id.toString() === req.observation.userId.toString()) {
      return next();
    }
    const hasPermission = await eventPermissions.userHasEventPermission(
      req.event,
      req.user.id,
      "update"
    );
    if (hasPermission) {
      return next();
    }
    res.sendStatus(403);
  }

  function getUserForObservation(req, res, next) {
    let userId = req.observation.userId;
    if (!userId) return next();

    new api.User().getById(userId, function (err, user) {
      if (err) return next(err);

      req.observationUser = user;
      next();
    });
  }

  function getIconForObservation(req, res, next) {
    let form = {};
    let primary;
    let secondary;
    if (req.observation.properties.forms.length) {
      let formId = req.observation.properties.forms[0].formId;
      let formDefinitions = req.event.forms.filter(function (form) {
        return form._id === formId;
      });

      if (formDefinitions.length) {
        form = formDefinitions[0];
        primary = req.observation.properties.forms[0][form.primaryField];
        secondary = req.observation.properties.forms[0][form.letiantField];
      }
    }

    new api.Icon(req.event._id, form._id, primary, secondary).getIcon(function (
      err,
      icon
    ) {
      if (err) return next(err);

      req.observationIcon = icon;
      next();
    });
  }

  app.get(
    "/api/events/:eventId/observations/(:observationId).zip",
    security.authentication.bearerAuthentication,
    validateObservationReadAccess,
    getUserForObservation,
    getIconForObservation,
    function (req, res) {
      const formMap = {};
      req.event.forms.forEach(function (form) {
        const fieldsByName = {};
        form.fields.forEach(function (field) {
          fieldsByName[field.name] = field;
        });
        form.fieldsByName = fieldsByName;

        formMap[form.id] = form;
      });

      res.attachment(req.observation._id + ".zip");
      const archive = archiver("zip");
      archive.pipe(res);

      res.render(
        "observation",
        {
          event: req.event,
          formMap: formMap,
          observation: req.observation,
          center: turfCentroid(req.observation).geometry,
          user: req.observationUser,
        },
        function (err, html) {
          if (!err) {
            archive.append(html, { name: req.observation._id + "/index.html" });

            if (req.observationIcon) {
              const iconPath = path.join(
                environment.iconBaseDirectory,
                req.observationIcon.relativePath
              );
              archive.file(iconPath, {
                name: req.observation._id + "/media/icon.png",
              });
            }

            req.observation.attachments.forEach(function (attachment) {
              archive.file(
                path.join(
                  environment.attachmentBaseDirectory,
                  attachment.relativePath
                ),
                { name: req.observation._id + "/media/" + attachment.name }
              );
            });
          } else {
            log.warn(err);
          }

          archive.finalize();
        }
      );
    }
  );

  app.put(
    "/api/events/:eventId/observations/:observationId/important",
    security.authentication.bearerAuthentication,
    authorizeEventAccess("UPDATE_EVENT", "update"),
    function (req, res, next) {
      const important = {
        userId: req.user._id,
        timestamp: new Date(),
        description: req.body.description,
      };

      new api.Observation(req.event).addImportant(
        req.observation._id,
        important,
        function (err, updatedObservation) {
          if (err) return next(err);
          if (!updatedObservation)
            return res
              .status(404)
              .send("Observation with id " + req.params.id + " does not exist");

          const response = observationXform.transform(
            updatedObservation,
            transformOptions(req)
          );
          res.json(response);
        }
      );
    }
  );

  app.delete(
    "/api/events/:eventId/observations/:observationId/important",
    security.authentication.bearerAuthentication,
    authorizeEventAccess("UPDATE_EVENT", "update"),
    function (req, res, next) {
      new api.Observation(req.event).removeImportant(
        req.observation._id,
        function (err, updatedObservation) {
          if (err) return next(err);
          if (!updatedObservation)
            return res
              .status(404)
              .send("Observation with id " + req.params.id + " does not exist");

          const response = observationXform.transform(
            updatedObservation,
            transformOptions(req)
          );
          res.json(response);
        }
      );
    }
  );

  app.post(
    "/api/events/:eventId/observations/:observationId/states",
    security.authentication.bearerAuthentication,
    authorizeDeleteAccess,
    function (req, res) {
      let state = req.body;
      if (!state) {
        return res.send(400);
      }
      if (!state.name) {
        return res.status(400).send("name required");
      }
      if (state.name !== "active" && state.name !== "archive") {
        return res
          .status(400)
          .send("state name must be one of 'active', 'complete', 'archive'");
      }
      state = { name: state.name };
      if (req.user) {
        state.userId = req.user._id;
      }
      new api.Observation(req.event).addState(
        req.observation._id,
        state,
        function (err, state) {
          if (err) {
            return res
              .status(400)
              .send("state is already " + "'" + state.name + "'");
          }
          res.status(201).json(state);
        }
      );
    }
  );
};
