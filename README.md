# Envisioner

A 2D home design and 3D visualization platform that helps users visualize architectural spaces before construction.

## Local floor-plan conversion

On the configured Windows installation, run `ml\start_review_model.cmd` from the project folder. Open **AI Convert** in the app to upload a plan, set its scale, inspect the detections and generate an editable 3D project. [Model setup, evaluation results and data terms](ml/RELEASE.md)

## Current Features

- Draw walls on a 2D grid.
- View walls in a live 3D scene.
- Add visible doors with frames and panels.
- Add visible windows with frames and glass panes.
- Move, select, and delete walls, doors, and windows.
- Undo and redo design changes.
- Create roofs for arbitrary closed wall structures.
- Choose whether each closed structure has a roof.
- Choose flat or gable roofs and customize the gable angle.
- Save and load house designs as JSON.

## Technology Stack

- React
- Three.js
- React Three Fiber
- JavaScript
- Vite

## Running Locally

To run the project locally, install dependencies and start the development server:

```bash
npm install
npm run dev
```

The development server normally runs at [http://localhost:5173](http://localhost:5173).

## Project Status

Envisioner is an active prototype. The current focus is the core 2D-to-3D home-design experience.

## Planned Features

- Wall and floor materials.
- Interior furniture and decoration.
- Importing 2D floor plans.
- AI-generated house design options.
- AR and VR house tours.
- Exporting models for external visualization.

## Disclaimer

Envisioner is a visualization and planning tool. It does not replace a qualified architect, structural engineer, building-code review, or professional construction drawings.
